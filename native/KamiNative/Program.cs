using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;

namespace KamiNative
{
    /// <summary>
    /// Uso:
    ///   kami-native audio [--ignore a.exe;b.exe] [--ignore-pid 123] [--only-pid 456]
    ///       → escreve PCM float32 estéreo 48 kHz no stdout até o stdin fechar.
    ///   kami-native sys
    ///       → serviço de consultas (janela em foco, posição de janelas, apps com áudio...).
    /// </summary>
    internal static class Program
    {
        [MTAThread]
        private static int Main(string[] args)
        {
            if (args.Length == 0)
            {
                Console.Error.WriteLine("uso: kami-native audio|sys [opções]");
                return 2;
            }

            try
            {
                switch (args[0])
                {
                    case "audio": return RunAudio(args);
                    case "sys": SysService.Run(); return 0;
                    default:
                        Console.Error.WriteLine("modo desconhecido: " + args[0]);
                        return 2;
                }
            }
            catch (Exception e)
            {
                Log.Write("erro fatal: " + e);
                return 1;
            }
        }

        private static int RunAudio(string[] args)
        {
            if (Environment.OSVersion.Version.Build < 19041)
            {
                Log.Write("captura de áudio por app exige Windows 10 versão 2004 ou mais recente");
                return 3;
            }

            var opt = new AudioEngineOptions();
            for (int i = 1; i < args.Length - 1; i++)
            {
                switch (args[i])
                {
                    case "--ignore":
                        foreach (string exe in args[++i].Split(new[] { ';', ',' }, StringSplitOptions.RemoveEmptyEntries))
                            opt.IgnoredExes.Add(exe.Trim());
                        break;
                    case "--ignore-pid":
                        opt.IgnoredRoots.Add(uint.Parse(args[++i]));
                        break;
                    case "--only-pid":
                        opt.OnlyPid = uint.Parse(args[++i]);
                        break;
                }
            }

            Stream stdout = Console.OpenStandardOutput();
            using (var engine = new AudioEngine(opt, stdout))
            {
                engine.Start();
                Log.Write("captura iniciada");

                // Encerra quando o processo pai fecha o stdin (ou morre).
                var exit = new ManualResetEvent(false);
                new Thread(() =>
                {
                    try
                    {
                        var stdin = Console.OpenStandardInput();
                        var buf = new byte[64];
                        while (stdin.Read(buf, 0, buf.Length) > 0) { }
                    }
                    catch { }
                    exit.Set();
                }) { IsBackground = true }.Start();

                while (!exit.WaitOne(250) && engine.Running) { }
            }
            return 0;
        }
    }
}
