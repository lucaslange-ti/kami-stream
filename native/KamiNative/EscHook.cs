using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace KamiNative
{
    /// <summary>
    /// Gancho global de teclado (WH_KEYBOARD_LL) usado só enquanto alguém controla este computador.
    /// Observa APENAS a tecla Esc (nada mais é lido nem repassado) e não bloqueia nenhuma tecla.
    /// Avisa cada vez que Esc é apertado (ignora a repetição automática de quem segura a tecla),
    /// venha do teclado físico ou do controle remoto.
    /// </summary>
    internal sealed class EscHook
    {
        private const int WH_KEYBOARD_LL = 13;
        private const int WM_KEYDOWN = 0x0100, WM_KEYUP = 0x0101, WM_SYSKEYDOWN = 0x0104, WM_SYSKEYUP = 0x0105;
        private const int VK_ESCAPE = 0x1B;
        private const uint WM_QUIT = 0x0012;

        private delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct KBDLLHOOKSTRUCT { public uint VkCode, ScanCode, Flags, Time; public IntPtr ExtraInfo; }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSG { public IntPtr Hwnd; public uint Message; public IntPtr WParam, LParam; public uint Time; public int X, Y; }

        [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr mod, uint threadId);
        [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] private static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
        [DllImport("user32.dll")] private static extern bool PostThreadMessage(uint threadId, uint msg, IntPtr wParam, IntPtr lParam);
        [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string name);

        private readonly Action _onEsc;
        private readonly HookProc _proc;
        private Thread _thread;
        private uint _threadId;
        private bool _down;

        public EscHook(Action onEsc)
        {
            _onEsc = onEsc;
            _proc = Callback;
        }

        public bool Running => _thread != null;

        public void Start()
        {
            if (_thread != null) return;
            var ready = new ManualResetEvent(false);
            _thread = new Thread(() =>
            {
                _threadId = GetCurrentThreadId();
                IntPtr hook = SetWindowsHookEx(WH_KEYBOARD_LL, _proc, GetModuleHandle(null), 0);
                ready.Set();
                if (hook == IntPtr.Zero)
                {
                    Log.Write("gancho do Esc falhou: " + Marshal.GetLastWin32Error());
                    return;
                }
                while (GetMessage(out _, IntPtr.Zero, 0, 0) > 0) { }
                UnhookWindowsHookEx(hook);
            }) { IsBackground = true, Name = "esc-hook" };
            _thread.Start();
            ready.WaitOne(2000);
        }

        public void Stop()
        {
            if (_thread == null) return;
            PostThreadMessage(_threadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
            _thread.Join(1000);
            _thread = null;
            _down = false;
        }

        private IntPtr Callback(int code, IntPtr wParam, IntPtr lParam)
        {
            if (code >= 0)
            {
                var info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
                if (info.VkCode == VK_ESCAPE)
                {
                    int msg = wParam.ToInt32();
                    if (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN)
                    {
                        if (!_down) ThreadPool.QueueUserWorkItem(_ => _onEsc());
                        _down = true;
                    }
                    else if (msg == WM_KEYUP || msg == WM_SYSKEYUP) _down = false;
                }
            }
            return CallNextHookEx(IntPtr.Zero, code, wParam, lParam);
        }
    }
}
