using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace KamiNative
{
    internal sealed class ProcInfo
    {
        public uint Pid;
        public uint ParentPid;
        public string Exe;
    }

    /// <summary>Foto instantânea da árvore de processos (via Toolhelp, funciona até para processos elevados).</summary>
    internal sealed class ProcessTable
    {
        public readonly Dictionary<uint, ProcInfo> ByPid = new Dictionary<uint, ProcInfo>();

        public static ProcessTable Snapshot()
        {
            var table = new ProcessTable();
            IntPtr snap = Native.CreateToolhelp32Snapshot(Native.TH32CS_SNAPPROCESS, 0);
            if (snap == Native.INVALID_HANDLE_VALUE) return table;
            try
            {
                var entry = new PROCESSENTRY32W { dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W)) };
                if (!Native.Process32FirstW(snap, ref entry)) return table;
                do
                {
                    table.ByPid[entry.th32ProcessID] = new ProcInfo
                    {
                        Pid = entry.th32ProcessID,
                        ParentPid = entry.th32ParentProcessID,
                        Exe = entry.szExeFile ?? ""
                    };
                } while (Native.Process32NextW(snap, ref entry));
            }
            finally { Native.CloseHandle(snap); }
            return table;
        }

        public string ExeOf(uint pid) => ByPid.TryGetValue(pid, out var p) ? p.Exe : "";

        /// <summary>Percorre o processo e seus ancestrais (protegido contra ciclos por reuso de PID).</summary>
        public IEnumerable<ProcInfo> SelfAndAncestors(uint pid)
        {
            var seen = new HashSet<uint>();
            uint current = pid;
            for (int depth = 0; depth < 64; depth++)
            {
                if (!seen.Add(current) || !ByPid.TryGetValue(current, out var info)) yield break;
                yield return info;
                if (info.ParentPid == 0 || info.ParentPid == current) yield break;
                current = info.ParentPid;
            }
        }

        public bool IsDescendantOf(uint pid, uint ancestor)
        {
            foreach (var p in SelfAndAncestors(pid))
                if (p.Pid == ancestor) return true;
            return false;
        }

        public static string FullPath(uint pid)
        {
            IntPtr h = Native.OpenProcess(Native.PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
            if (h == IntPtr.Zero) return null;
            try
            {
                var sb = new StringBuilder(1024);
                uint size = (uint)sb.Capacity;
                return Native.QueryFullProcessImageNameW(h, 0, sb, ref size) ? sb.ToString() : null;
            }
            finally { Native.CloseHandle(h); }
        }

        /// <summary>Nome amigável do app (descrição do executável, ou o nome do arquivo).</summary>
        public static string FriendlyName(uint pid, string exe)
        {
            try
            {
                string path = FullPath(pid);
                if (path != null)
                {
                    string desc = FileVersionInfo.GetVersionInfo(path).FileDescription;
                    if (!string.IsNullOrWhiteSpace(desc)) return desc.Trim();
                }
            }
            catch { }
            return Path.GetFileNameWithoutExtension(exe);
        }
    }
}
