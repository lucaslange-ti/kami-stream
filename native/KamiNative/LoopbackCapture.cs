using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace KamiNative
{
    /// <summary>
    /// Captura de áudio de um processo (e de todos os seus filhos) usando a Process Loopback API
    /// do Windows 10 2004+. Em modo "exclude" captura tudo MENOS a árvore do processo.
    /// Sempre entrega float32 estéreo 48 kHz intercalado.
    /// </summary>
    internal sealed class LoopbackCapture : IDisposable
    {
        public const int SampleRate = 48000;
        public const int Channels = 2;

        public readonly uint TargetPid;
        public readonly bool Exclude;

        /// <summary>Chamado na thread de captura com (amostras intercaladas, quantidade de frames).</summary>
        public Action<float[], int> OnData;

        private IAudioClient _client;
        private IAudioCaptureClient _capture;
        private IntPtr _event;
        private Thread _thread;
        private volatile bool _running;
        private bool _isFloat;
        private float[] _scratch = new float[SampleRate * Channels / 10];

        private LoopbackCapture(uint pid, bool exclude)
        {
            TargetPid = pid;
            Exclude = exclude;
        }

        [ComVisible(true)]
        private sealed class ActivationHandler : IActivateAudioInterfaceCompletionHandler, IAgileObject
        {
            public readonly ManualResetEvent Done = new ManualResetEvent(false);
            public int Hr;
            public object Result;

            public void ActivateCompleted(IActivateAudioInterfaceAsyncOperation op)
            {
                try { op.GetActivateResult(out Hr, out Result); }
                catch (Exception e) { Hr = Marshal.GetHRForException(e); }
                Done.Set();
            }
        }

        public static LoopbackCapture Start(uint pid, bool exclude)
        {
            var cap = new LoopbackCapture(pid, exclude);
            try
            {
                cap.Activate();
                cap.Initialize();
                cap._thread = new Thread(cap.Run) { IsBackground = true, Name = "capture-" + pid, Priority = ThreadPriority.Highest };
                cap._running = true;
                cap._thread.Start();
                return cap;
            }
            catch
            {
                cap.Dispose();
                throw;
            }
        }

        private void Activate()
        {
            // AUDIOCLIENT_ACTIVATION_PARAMS { ActivationType = PROCESS_LOOPBACK, { TargetProcessId, ProcessLoopbackMode } }
            IntPtr parameters = Marshal.AllocHGlobal(12);
            IntPtr propVariant = Marshal.AllocHGlobal(24);
            try
            {
                Marshal.WriteInt32(parameters, 0, 1);
                Marshal.WriteInt32(parameters, 4, (int)TargetPid);
                Marshal.WriteInt32(parameters, 8, Exclude ? 1 : 0);

                // PROPVARIANT { vt = VT_BLOB, blob = { cbSize, pBlobData } }
                for (int i = 0; i < 24; i += 4) Marshal.WriteInt32(propVariant, i, 0);
                Marshal.WriteInt16(propVariant, 0, 65);
                Marshal.WriteInt32(propVariant, 8, 12);
                Marshal.WriteIntPtr(propVariant, 16, parameters);

                var handler = new ActivationHandler();
                Native.ActivateAudioInterfaceAsync(AudioConsts.VirtualProcessLoopback, AudioConsts.IID_IAudioClient, propVariant, handler, out var op);
                if (!handler.Done.WaitOne(5000)) throw new TimeoutException("Ativação do áudio demorou demais");
                GC.KeepAlive(op);
                if (handler.Hr != 0) Marshal.ThrowExceptionForHR(handler.Hr);
                _client = (IAudioClient)handler.Result;
            }
            finally
            {
                Marshal.FreeHGlobal(propVariant);
                Marshal.FreeHGlobal(parameters);
            }
        }

        private void Initialize()
        {
            const uint flags = AudioConsts.STREAMFLAGS_LOOPBACK | AudioConsts.STREAMFLAGS_EVENTCALLBACK
                             | AudioConsts.STREAMFLAGS_AUTOCONVERTPCM | AudioConsts.STREAMFLAGS_SRC_DEFAULT_QUALITY;
            const long bufferDuration = 200_000; // 20 ms

            // Tenta float32 (melhor qualidade); se o sistema recusar, cai para PCM 16 bits.
            int hr = _client.Initialize(0, flags, bufferDuration, 0, WaveFormat(3, 32), IntPtr.Zero);
            _isFloat = hr == 0;
            if (hr != 0)
            {
                hr = _client.Initialize(0, flags, bufferDuration, 0, WaveFormat(1, 16), IntPtr.Zero);
                if (hr != 0) Marshal.ThrowExceptionForHR(hr);
            }

            _event = Native.CreateEventW(IntPtr.Zero, false, false, IntPtr.Zero);
            Check(_client.SetEventHandle(_event));
            Check(_client.GetService(AudioConsts.IID_IAudioCaptureClient, out var svc));
            _capture = (IAudioCaptureClient)svc;
            Check(_client.Start());
        }

        private static IntPtr _floatFormat, _pcmFormat;

        private static IntPtr WaveFormat(short tag, short bits)
        {
            ref IntPtr slot = ref (tag == 3 ? ref _floatFormat : ref _pcmFormat);
            if (slot != IntPtr.Zero) return slot;
            // WAVEFORMATEX (18 bytes)
            IntPtr p = Marshal.AllocHGlobal(18);
            short blockAlign = (short)(Channels * bits / 8);
            Marshal.WriteInt16(p, 0, tag);
            Marshal.WriteInt16(p, 2, Channels);
            Marshal.WriteInt32(p, 4, SampleRate);
            Marshal.WriteInt32(p, 8, SampleRate * blockAlign);
            Marshal.WriteInt16(p, 12, blockAlign);
            Marshal.WriteInt16(p, 14, bits);
            Marshal.WriteInt16(p, 16, 0);
            slot = p;
            return p;
        }

        private static void Check(int hr)
        {
            if (hr != 0) Marshal.ThrowExceptionForHR(hr);
        }

        private void Run()
        {
            uint taskIndex = 0;
            IntPtr mmcss = Native.AvSetMmThreadCharacteristicsW("Pro Audio", ref taskIndex);
            try
            {
                while (_running)
                {
                    Native.WaitForSingleObject(_event, 100);
                    if (!_running) break;
                    Drain();
                }
            }
            catch (Exception e)
            {
                Log.Write("captura " + TargetPid + " falhou: " + e.Message);
            }
            finally
            {
                if (mmcss != IntPtr.Zero) Native.AvRevertMmThreadCharacteristics(mmcss);
            }
        }

        private unsafe void Drain()
        {
            while (_running && _capture.GetNextPacketSize(out uint packet) == 0 && packet > 0)
            {
                if (_capture.GetBuffer(out IntPtr data, out uint frames, out uint bufFlags, out _, out _) != 0) return;
                int samples = (int)frames * Channels;
                if (_scratch.Length < samples) _scratch = new float[samples];

                if ((bufFlags & AudioConsts.BUFFERFLAGS_SILENT) != 0 || data == IntPtr.Zero)
                {
                    Array.Clear(_scratch, 0, samples);
                }
                else if (_isFloat)
                {
                    Marshal.Copy(data, _scratch, 0, samples);
                }
                else
                {
                    short* src = (short*)data;
                    for (int i = 0; i < samples; i++) _scratch[i] = src[i] / 32768f;
                }

                _capture.ReleaseBuffer(frames);
                OnData?.Invoke(_scratch, (int)frames);
            }
        }

        public void Dispose()
        {
            _running = false;
            if (_thread != null && _thread != Thread.CurrentThread) _thread.Join(500);
            try { _client?.Stop(); } catch { }
            if (_capture != null) { Marshal.ReleaseComObject(_capture); _capture = null; }
            if (_client != null) { Marshal.ReleaseComObject(_client); _client = null; }
            if (_event != IntPtr.Zero) { Native.CloseHandle(_event); _event = IntPtr.Zero; }
        }
    }
}
