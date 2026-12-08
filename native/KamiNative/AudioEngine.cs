using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;

namespace KamiNative
{
    internal sealed class AudioEngineOptions
    {
        /// <summary>Executáveis cujo áudio nunca deve ir para a transmissão (ex.: Discord.exe).</summary>
        public HashSet<string> IgnoredExes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        /// <summary>Árvores de processos sempre ignoradas (o próprio Kami Stream).</summary>
        public HashSet<uint> IgnoredRoots = new HashSet<uint>();
        /// <summary>Quando definido, captura só este app (compartilhamento de janela).</summary>
        public uint OnlyPid;
    }

    /// <summary>
    /// Decide como capturar o áudio respeitando a lista de apps ignorados:
    ///  • nada para ignorar além do próprio app → 1 captura em modo "excluir" (mais eficiente);
    ///  • há apps ignorados abertos → captura cada app que está tocando som (modo "incluir") e mixa.
    /// A cada 1,5 s a situação é reavaliada (apps abrindo/fechando).
    /// </summary>
    internal sealed class AudioEngine : IDisposable
    {
        private const int Ch = LoopbackCapture.Channels;
        private const int MixFrames = 480;              // 10 ms
        private const int WaitFrames = 1440;            // espera até 30 ms por fontes atrasadas
        private const int MaxBufferedFrames = 9600;     // 200 ms → acima disso descarta (latência)

        private readonly AudioEngineOptions _opt;
        private readonly Stream _out;
        private readonly object _outLock = new object();
        private readonly object _mixLock = new object();
        private readonly Dictionary<uint, Source> _includes = new Dictionary<uint, Source>();
        private LoopbackCapture _exclude;
        private Timer _timer;
        private Thread _mixThread;
        private readonly AutoResetEvent _mixSignal = new AutoResetEvent(false);
        private volatile bool _running = true;
        private byte[] _bytes = new byte[0];
        private readonly float[] _mix = new float[MixFrames * Ch];
        private string _lastState = "";

        private sealed class Source
        {
            public LoopbackCapture Capture;
            public float[] Ring = new float[MaxBufferedFrames * Ch * 2];
            public int Read, Count; // em amostras
        }

        public AudioEngine(AudioEngineOptions options, Stream output)
        {
            _opt = options;
            _out = output;
        }

        public void Start()
        {
            _mixThread = new Thread(MixLoop) { IsBackground = true, Name = "mixer", Priority = ThreadPriority.AboveNormal };
            _mixThread.Start();
            lock (_reconcileLock) Reconcile();
            _timer = new Timer(_ =>
            {
                if (!Monitor.TryEnter(_reconcileLock)) return;
                try { Reconcile(); }
                catch (Exception e) { Log.Write("reconcile: " + e.Message); }
                finally { Monitor.Exit(_reconcileLock); }
            }, null, 1500, 1500);
        }

        private readonly object _reconcileLock = new object();

        // ───────────── decisão de modo ─────────────

        private bool IsIgnored(ProcessTable table, uint pid)
        {
            if (pid == (uint)System.Diagnostics.Process.GetCurrentProcess().Id) return true;
            foreach (var p in table.SelfAndAncestors(pid))
            {
                if (_opt.IgnoredRoots.Contains(p.Pid)) return true;
                if (_opt.IgnoredExes.Contains(p.Exe)) return true;
            }
            return false;
        }

        private void Reconcile()
        {
            if (!_running) return;
            var table = ProcessTable.Snapshot();

            if (_opt.OnlyPid != 0)
            {
                SetIncludes(table.ByPid.ContainsKey(_opt.OnlyPid) ? new HashSet<uint> { _opt.OnlyPid } : new HashSet<uint>(), table);
                return;
            }

            bool ignoredRunning = table.ByPid.Values.Any(p => _opt.IgnoredExes.Contains(p.Exe));
            var roots = _opt.IgnoredRoots.Where(r => table.ByPid.ContainsKey(r)).ToList();

            if (!ignoredRunning && roots.Count <= 1)
            {
                // Modo simples: tudo menos o próprio Kami Stream.
                uint target = roots.Count == 1 ? roots[0] : (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
                SetIncludes(new HashSet<uint>(), table);
                if (_exclude == null || _exclude.TargetPid != target)
                {
                    _exclude?.Dispose();
                    _exclude = null;
                    try
                    {
                        _exclude = LoopbackCapture.Start(target, true);
                        _exclude.OnData = WriteDirect;
                    }
                    catch (Exception e) { Log.Write("captura (excluir) falhou: " + e.Message); }
                }
                Report("exclude:" + target);
                return;
            }

            // Modo mix: captura individualmente cada app que tem sessão de áudio e não está ignorado.
            if (_exclude != null) { _exclude.Dispose(); _exclude = null; }
            var wanted = new HashSet<uint>();
            foreach (uint pid in AudioSessions.ActivePids())
            {
                if (pid == 0 || !table.ByPid.ContainsKey(pid) || IsIgnored(table, pid)) continue;
                wanted.Add(pid);
            }
            // Evita capturar duas vezes: se um ancestral já está incluído, a árvore dele já cobre o filho.
            foreach (uint pid in wanted.ToList())
                if (table.SelfAndAncestors(pid).Skip(1).Any(a => wanted.Contains(a.Pid))) wanted.Remove(pid);

            SetIncludes(wanted, table);
        }

        private void SetIncludes(HashSet<uint> wanted, ProcessTable table)
        {
            if (wanted.Count > 0 && _exclude != null) { _exclude.Dispose(); _exclude = null; }

            foreach (uint pid in _includes.Keys.ToList())
            {
                if (wanted.Contains(pid)) continue;
                _includes[pid].Capture.Dispose();
                lock (_mixLock) _includes.Remove(pid);
            }
            foreach (uint pid in wanted)
            {
                if (_includes.ContainsKey(pid)) continue;
                try
                {
                    var src = new Source();
                    src.Capture = LoopbackCapture.Start(pid, false);
                    src.Capture.OnData = (data, frames) => Push(src, data, frames);
                    lock (_mixLock) _includes[pid] = src;
                }
                catch (Exception e) { Log.Write("captura de " + table.ExeOf(pid) + " falhou: " + e.Message); }
            }
            if (_includes.Count > 0 || _exclude == null)
                Report("include:" + string.Join(",", _includes.Keys.OrderBy(k => k).Select(k => table.ExeOf(k))));
        }

        private void Report(string state)
        {
            if (state == _lastState) return;
            _lastState = state;
            Log.Write("estado " + state);
        }

        // ───────────── saída ─────────────

        private void WriteDirect(float[] data, int frames) => Write(data, frames * Ch);

        private void Write(float[] data, int samples)
        {
            lock (_outLock)
            {
                int n = samples * 4;
                if (_bytes.Length < n) _bytes = new byte[n];
                Buffer.BlockCopy(data, 0, _bytes, 0, n);
                try { _out.Write(_bytes, 0, n); _out.Flush(); }
                catch (IOException) { _running = false; }
            }
        }

        // ───────────── mixer ─────────────

        private void Push(Source s, float[] data, int frames)
        {
            int samples = frames * Ch;
            lock (_mixLock)
            {
                int cap = s.Ring.Length;
                if (s.Count + samples > cap)
                {
                    int drop = s.Count + samples - cap;
                    s.Read = (s.Read + drop) % cap;
                    s.Count -= drop;
                }
                int write = (s.Read + s.Count) % cap;
                int first = Math.Min(samples, cap - write);
                Array.Copy(data, 0, s.Ring, write, first);
                if (first < samples) Array.Copy(data, first, s.Ring, 0, samples - first);
                s.Count += samples;
            }
            _mixSignal.Set();
        }

        private void MixLoop()
        {
            while (_running)
            {
                _mixSignal.WaitOne(50);
                while (_running && MixOnce()) { }
            }
        }

        private bool MixOnce()
        {
            lock (_mixLock)
            {
                if (_includes.Count == 0) return false;
                int need = MixFrames * Ch;
                int max = 0;
                bool allReady = true;
                foreach (var s in _includes.Values)
                {
                    // Limita a latência: se uma fonte acumulou demais, descarta o excesso.
                    if (s.Count > MaxBufferedFrames * Ch)
                    {
                        int drop = s.Count - 2 * need;
                        s.Read = (s.Read + drop) % s.Ring.Length;
                        s.Count -= drop;
                    }
                    max = Math.Max(max, s.Count);
                    if (s.Count < need) allReady = false;
                }
                if (max < need) return false;
                if (!allReady && max < WaitFrames * Ch) return false;

                Array.Clear(_mix, 0, need);
                foreach (var s in _includes.Values)
                {
                    if (s.Count < need) continue;
                    int cap = s.Ring.Length;
                    for (int i = 0; i < need; i++) _mix[i] += s.Ring[(s.Read + i) % cap];
                    s.Read = (s.Read + need) % cap;
                    s.Count -= need;
                }
            }
            for (int i = 0; i < _mix.Length; i++)
            {
                float v = _mix[i];
                _mix[i] = v > 1f ? 1f : (v < -1f ? -1f : v);
            }
            Write(_mix, _mix.Length);
            return true;
        }

        public bool Running => _running;

        public void Dispose()
        {
            _running = false;
            _timer?.Dispose();
            _exclude?.Dispose();
            foreach (var s in _includes.Values) s.Capture.Dispose();
            _includes.Clear();
            _mixSignal.Set();
        }
    }

    /// <summary>Lista os processos que têm sessão de áudio em qualquer saída de som ativa.</summary>
    internal static class AudioSessions
    {
        public static List<uint> ActivePids()
        {
            var result = new List<uint>();
            var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
            try
            {
                if (enumerator.EnumAudioEndpoints(AudioConsts.eRender, AudioConsts.DEVICE_STATE_ACTIVE, out var devices) != 0) return result;
                devices.GetCount(out uint count);
                for (uint i = 0; i < count; i++)
                {
                    if (devices.Item(i, out var device) != 0) continue;
                    try
                    {
                        if (device.Activate(AudioConsts.IID_IAudioSessionManager2, AudioConsts.CLSCTX_ALL, IntPtr.Zero, out var mgrObj) != 0) continue;
                        var mgr = (IAudioSessionManager2)mgrObj;
                        if (mgr.GetSessionEnumerator(out var sessions) == 0)
                        {
                            sessions.GetCount(out int n);
                            for (int k = 0; k < n; k++)
                            {
                                if (sessions.GetSession(k, out var sObj) != 0) continue;
                                var s2 = sObj as IAudioSessionControl2;
                                if (s2 != null && s2.GetProcessId(out uint pid) == 0 && pid != 0 && !result.Contains(pid))
                                    result.Add(pid);
                                if (sObj != null) Marshal.ReleaseComObject(sObj);
                            }
                            Marshal.ReleaseComObject(sessions);
                        }
                        Marshal.ReleaseComObject(mgr);
                    }
                    finally { Marshal.ReleaseComObject(device); }
                }
                Marshal.ReleaseComObject(devices);
            }
            finally { Marshal.ReleaseComObject(enumerator); }
            return result;
        }
    }
}
