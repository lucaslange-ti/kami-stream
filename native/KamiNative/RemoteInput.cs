using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;

namespace KamiNative
{
    /// <summary>
    /// Controle remoto: injeta mouse e teclado com SendInput.
    /// Coordenadas chegam em pixels físicos da área de trabalho virtual (o processo é PerMonitorV2).
    /// Teclas chegam como scan codes (independe do layout: a tecla física é a mesma).
    /// Guarda o que está pressionado para soltar tudo quando o controle termina.
    /// </summary>
    internal static class RemoteInput
    {
        private const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
        private const uint MOUSEEVENTF_MOVE = 0x0001, MOUSEEVENTF_LEFTDOWN = 0x0002, MOUSEEVENTF_LEFTUP = 0x0004,
            MOUSEEVENTF_RIGHTDOWN = 0x0008, MOUSEEVENTF_RIGHTUP = 0x0010, MOUSEEVENTF_MIDDLEDOWN = 0x0020,
            MOUSEEVENTF_MIDDLEUP = 0x0040, MOUSEEVENTF_WHEEL = 0x0800, MOUSEEVENTF_HWHEEL = 0x1000,
            MOUSEEVENTF_VIRTUALDESK = 0x4000, MOUSEEVENTF_ABSOLUTE = 0x8000;
        private const uint KEYEVENTF_EXTENDEDKEY = 0x0001, KEYEVENTF_KEYUP = 0x0002, KEYEVENTF_SCANCODE = 0x0008;
        private const int SM_XVIRTUALSCREEN = 76, SM_YVIRTUALSCREEN = 77, SM_CXVIRTUALSCREEN = 78, SM_CYVIRTUALSCREEN = 79;

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public IntPtr dwExtraInfo; }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT { public uint type; public InputUnion u; }

        [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint count, INPUT[] inputs, int size);
        [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);

        private static readonly HashSet<string> HeldButtons = new HashSet<string>();
        private static readonly HashSet<int> HeldKeys = new HashSet<int>(); // scan | (extended << 16)

        private static void Send(INPUT input)
        {
            SendInput(1, new[] { input }, Marshal.SizeOf(typeof(INPUT)));
        }

        private static INPUT Mouse(uint flags, int dx = 0, int dy = 0, uint data = 0) =>
            new INPUT { type = INPUT_MOUSE, u = new InputUnion { mi = new MOUSEINPUT { dx = dx, dy = dy, mouseData = data, dwFlags = flags } } };

        private static void MoveTo(int x, int y)
        {
            int vx = GetSystemMetrics(SM_XVIRTUALSCREEN), vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            int vw = Math.Max(2, GetSystemMetrics(SM_CXVIRTUALSCREEN)), vh = Math.Max(2, GetSystemMetrics(SM_CYVIRTUALSCREEN));
            int nx = (int)Math.Round((x - vx) * 65535.0 / (vw - 1));
            int ny = (int)Math.Round((y - vy) * 65535.0 / (vh - 1));
            Send(Mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, nx, ny));
        }

        private static void Button(string button, bool down)
        {
            uint flags;
            switch (button)
            {
                case "right": flags = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP; break;
                case "middle": flags = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP; break;
                default: button = "left"; flags = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP; break;
            }
            if (down) HeldButtons.Add(button);
            else HeldButtons.Remove(button);
            Send(Mouse(flags));
        }

        private static void Key(int scan, bool extended, bool down)
        {
            uint flags = KEYEVENTF_SCANCODE | (extended ? KEYEVENTF_EXTENDEDKEY : 0) | (down ? 0 : KEYEVENTF_KEYUP);
            int id = scan | (extended ? 1 << 16 : 0);
            if (down) HeldKeys.Add(id);
            else HeldKeys.Remove(id);
            Send(new INPUT { type = INPUT_KEYBOARD, u = new InputUnion { ki = new KEYBDINPUT { wScan = (ushort)scan, dwFlags = flags } } });
        }

        public static void ReleaseAll()
        {
            foreach (int id in new List<int>(HeldKeys)) Key(id & 0xFFFF, (id >> 16) != 0, false);
            foreach (string b in new List<string>(HeldButtons)) Button(b, false);
        }

        /// <summary>
        /// move X Y | button X Y left|right|middle down|up | wheel X Y DY DX | key SCAN 0|1 down|up | release
        /// Modo jogo (relativo, sem posição): rel DX DY | btn left|right|middle down|up | wheelrel DY DX
        /// </summary>
        public static void Handle(string arg)
        {
            string[] a = arg.Split(' ');
            int I(int i) => int.Parse(a[i], CultureInfo.InvariantCulture);
            switch (a[0])
            {
                case "move":
                    MoveTo(I(1), I(2));
                    break;
                case "button":
                    MoveTo(I(1), I(2));
                    Button(a[3], a[4] == "down");
                    break;
                case "wheel":
                    MoveTo(I(1), I(2));
                    int dy = I(3), dx = I(4);
                    if (dy != 0) Send(Mouse(MOUSEEVENTF_WHEEL, 0, 0, unchecked((uint)dy)));
                    if (dx != 0) Send(Mouse(MOUSEEVENTF_HWHEEL, 0, 0, unchecked((uint)dx)));
                    break;
                case "rel":
                    // Movimento relativo, como um mouse físico: é o que jogos com câmera no mouse leem.
                    int rx = Math.Max(-3000, Math.Min(3000, I(1)));
                    int ry = Math.Max(-3000, Math.Min(3000, I(2)));
                    if (rx != 0 || ry != 0) Send(Mouse(MOUSEEVENTF_MOVE, rx, ry));
                    break;
                case "btn":
                    Button(a[1], a[2] == "down");
                    break;
                case "wheelrel":
                    int wy = I(1), wx = I(2);
                    if (wy != 0) Send(Mouse(MOUSEEVENTF_WHEEL, 0, 0, unchecked((uint)wy)));
                    if (wx != 0) Send(Mouse(MOUSEEVENTF_HWHEEL, 0, 0, unchecked((uint)wx)));
                    break;
                case "key":
                    Key(I(1), a[2] == "1", a[3] == "down");
                    break;
                case "release":
                    ReleaseAll();
                    break;
                default:
                    throw new ArgumentException("input desconhecido: " + a[0]);
            }
        }
    }
}
