using System;
using System.Runtime.InteropServices;
using System.Threading;

namespace KamiNative
{
    /// <summary>
    /// Gancho global de mouse (WH_MOUSE_LL) numa thread própria com laço de mensagens.
    /// Avisa cada clique com o botão esquerdo, em coordenadas físicas da tela.
    /// </summary>
    internal sealed class MouseHook
    {
        private const int WH_MOUSE_LL = 14;
        private const int WM_LBUTTONDOWN = 0x0201;
        private const uint WM_QUIT = 0x0012;

        private delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct MSLLHOOKSTRUCT { public int X, Y; public uint MouseData, Flags, Time; public IntPtr ExtraInfo; }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSG { public IntPtr Hwnd; public uint Message; public IntPtr WParam, LParam; public uint Time; public int X, Y; }

        [DllImport("user32.dll", SetLastError = true)] private static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr mod, uint threadId);
        [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr wParam, IntPtr lParam);
        [DllImport("user32.dll")] private static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
        [DllImport("user32.dll")] private static extern bool PostThreadMessage(uint threadId, uint msg, IntPtr wParam, IntPtr lParam);
        [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr GetModuleHandle(string name);

        private readonly Action<int, int> _onClick;
        private readonly HookProc _proc; // mantém o delegate vivo (senão o GC o coleta)
        private Thread _thread;
        private uint _threadId;

        public MouseHook(Action<int, int> onClick)
        {
            _onClick = onClick;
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
                IntPtr hook = SetWindowsHookEx(WH_MOUSE_LL, _proc, GetModuleHandle(null), 0);
                ready.Set();
                if (hook == IntPtr.Zero)
                {
                    Log.Write("gancho de mouse falhou: " + Marshal.GetLastWin32Error());
                    return;
                }
                while (GetMessage(out _, IntPtr.Zero, 0, 0) > 0) { }
                UnhookWindowsHookEx(hook);
            }) { IsBackground = true, Name = "mouse-hook" };
            _thread.Start();
            ready.WaitOne(2000);
        }

        public void Stop()
        {
            if (_thread == null) return;
            PostThreadMessage(_threadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
            _thread.Join(1000);
            _thread = null;
        }

        private IntPtr Callback(int code, IntPtr wParam, IntPtr lParam)
        {
            if (code >= 0 && wParam.ToInt32() == WM_LBUTTONDOWN)
            {
                var info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
                // Repassa sem bloquear o mouse do sistema.
                int x = info.X, y = info.Y;
                ThreadPool.QueueUserWorkItem(_ => _onClick(x, y));
            }
            return CallNextHookEx(IntPtr.Zero, code, wParam, lParam);
        }
    }
}
