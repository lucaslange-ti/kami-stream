using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace KamiNative
{
    /// <summary>
    /// Serviço de consultas ao sistema. Lê comandos linha a linha no stdin ("&lt;id&gt; &lt;comando&gt; [arg]")
    /// e responde uma linha JSON por comando no stdout.
    /// </summary>
    internal static class SysService
    {
        private static readonly object OutLock = new object();
        private static StreamWriter _stdout;
        private static MouseHook _mouseHook;
        private static EscHook _escHook;

        /// <summary>Escreve uma linha JSON (respostas e eventos podem vir de threads diferentes).</summary>
        private static void Emit(string json)
        {
            lock (OutLock) _stdout.WriteLine(json);
        }

        public static void Run()
        {
            var stdin = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
            _stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            string line;
            while ((line = stdin.ReadLine()) != null)
            {
                string[] parts = line.Trim().Split(new[] { ' ' }, 3);
                if (parts.Length < 2) continue;
                string id = parts[0];
                string arg = parts.Length > 2 ? parts[2] : "";
                string body;
                try { body = Handle(parts[1], arg); }
                catch (Exception e) { body = "\"error\":" + Json.Str(e.Message); }
                Emit("{\"id\":" + Json.Str(id) + (body.Length > 0 ? "," + body : "") + "}");
            }
            _mouseHook?.Stop();
            _escHook?.Stop();
            RemoteInput.ReleaseAll(); // app fechou: não deixa tecla/botão preso
        }

        private static string Handle(string cmd, string arg)
        {
            switch (cmd)
            {
                case "ping":
                    return "\"ok\":true";
                case "escHook":
                {
                    // arg = "on" | "off". Cada Esc apertado chega como evento {"event":"esc"}.
                    _escHook ??= new EscHook(() => Emit("{\"event\":\"esc\"}"));
                    if (arg == "on") _escHook.Start();
                    else _escHook.Stop();
                    return "\"on\":" + Json.Bool(_escHook.Running);
                }
                case "input":
                    // Controle remoto (ver RemoteInput.Handle). Resposta vazia: o app não espera por ela.
                    RemoteInput.Handle(arg);
                    return "";
                case "mouseHook":
                {
                    // arg = "on" | "off". Cliques chegam como eventos {"event":"click","x":..,"y":..}
                    _mouseHook ??= new MouseHook((x, y) => Emit("{\"event\":\"click\",\"x\":" + x + ",\"y\":" + y + "}"));
                    if (arg == "on") _mouseHook.Start();
                    else _mouseHook.Stop();
                    return "\"on\":" + Json.Bool(_mouseHook.Running);
                }
                case "foreground":
                {
                    IntPtr hwnd = Native.GetForegroundWindow();
                    Native.GetWindowThreadProcessId(hwnd, out uint pid);
                    var table = ProcessTable.Snapshot();
                    return "\"hwnd\":" + Json.Str(hwnd.ToInt64().ToString(CultureInfo.InvariantCulture))
                         + ",\"pid\":" + pid + ",\"exe\":" + Json.Str(table.ExeOf(pid));
                }
                case "windowRect":
                {
                    IntPtr hwnd = new IntPtr(long.Parse(arg, CultureInfo.InvariantCulture));
                    if (!Native.IsWindow(hwnd)) return "\"exists\":false";
                    Native.DwmGetWindowAttribute(hwnd, Native.DWMWA_EXTENDED_FRAME_BOUNDS, out RECT r, 16);
                    return "\"exists\":true,\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"w\":" + (r.Right - r.Left) + ",\"h\":" + (r.Bottom - r.Top)
                         + ",\"minimized\":" + Json.Bool(Native.IsIconic(hwnd)) + ",\"visible\":" + Json.Bool(Native.IsWindowVisible(hwnd));
                }
                case "windowProcesses":
                {
                    // arg = lista de HWNDs separados por vírgula
                    var table = ProcessTable.Snapshot();
                    var items = new List<string>();
                    foreach (string h in arg.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries))
                    {
                        if (!long.TryParse(h, NumberStyles.Integer, CultureInfo.InvariantCulture, out long v)) continue;
                        Native.GetWindowThreadProcessId(new IntPtr(v), out uint pid);
                        if (pid == 0) continue;
                        items.Add("{\"hwnd\":" + Json.Str(h) + ",\"pid\":" + pid + ",\"exe\":" + Json.Str(table.ExeOf(pid)) + "}");
                    }
                    return "\"items\":[" + string.Join(",", items) + "]";
                }
                case "audioApps":
                {
                    // arg = PID do Kami Stream (para não listar a si mesmo)
                    uint.TryParse(arg, out uint self);
                    var table = ProcessTable.Snapshot();
                    var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    var items = new List<string>();
                    foreach (uint pid in AudioSessions.ActivePids())
                    {
                        string exe = table.ExeOf(pid);
                        if (exe.Length == 0 || (self != 0 && table.IsDescendantOf(pid, self)) || !seen.Add(exe)) continue;
                        items.Add("{\"pid\":" + pid + ",\"exe\":" + Json.Str(exe) + ",\"name\":" + Json.Str(ProcessTable.FriendlyName(pid, exe)) + "}");
                    }
                    return "\"items\":[" + string.Join(",", items) + "]";
                }
                case "processes":
                {
                    // Apps com nome amigável (para os seletores de "ignorar áudio" e "privacidade")
                    var table = ProcessTable.Snapshot();
                    var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    var items = new List<string>();
                    foreach (var p in table.ByPid.Values.OrderBy(p => p.Exe, StringComparer.OrdinalIgnoreCase))
                    {
                        if (p.Pid <= 4 || !seen.Add(p.Exe)) continue;
                        items.Add("{\"pid\":" + p.Pid + ",\"exe\":" + Json.Str(p.Exe) + "}");
                    }
                    return "\"items\":[" + string.Join(",", items) + "]";
                }
                default:
                    return "\"error\":" + Json.Str("comando desconhecido: " + cmd);
            }
        }
    }

    internal static class Json
    {
        public static string Bool(bool b) => b ? "true" : "false";

        public static string Str(string s)
        {
            if (s == null) return "null";
            var sb = new StringBuilder(s.Length + 2);
            sb.Append('"');
            foreach (char c in s)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }
    }

    internal static class Log
    {
        private static readonly object Gate = new object();

        /// <summary>Logs vão para o stderr (o stdout é reservado para dados).</summary>
        public static void Write(string message)
        {
            lock (Gate)
            {
                try { Console.Error.WriteLine("[kami-native] " + message); Console.Error.Flush(); } catch { }
            }
        }
    }
}
