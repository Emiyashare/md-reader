using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

partial class MainForm {
    // ── Files ──
    static readonly HashSet<string> SkipDirs = new HashSet<string>(
        StringComparer.OrdinalIgnoreCase) { "node_modules", "__pycache__", "$RECYCLE.BIN", "System Volume Information" };
    static bool IsDoc(string p) {
        string x = Path.GetExtension(p).ToLowerInvariant();
        return x == ".md" || x == ".markdown" || x == ".txt";
    }

    static object List(string root) {
        if (!Directory.Exists(root)) throw new Exception("noDir");
        root = Path.GetFullPath(root).TrimEnd('\\');
        if (root.EndsWith(":")) root += "\\";
        int cut = root.EndsWith("\\") ? root.Length : root.Length + 1;
        var files = new List<string>();
        var st = new Stack<string>();
        st.Push(root);
        Stopwatch w = Stopwatch.StartNew();
        bool more = false;
        while (st.Count > 0) {
            string d = st.Pop();
            try {
                foreach (string f in Directory.EnumerateFiles(d))
                    if (IsDoc(f)) files.Add(f.Substring(cut).Replace('\\', '/'));
                foreach (DirectoryInfo c in new DirectoryInfo(d).EnumerateDirectories())
                    if (!SkipDirs.Contains(c.Name) && !c.Name.StartsWith(".") &&
                        (c.Attributes & (FileAttributes.ReparsePoint | FileAttributes.System)) == 0)
                        st.Push(c.FullName);
            } catch (UnauthorizedAccessException) {
            } catch (IOException) {}
            if (files.Count > 20000 || w.ElapsedMilliseconds > 8000) {
                more = true;
                break;
            }
        }
        return new { root = root, files = files, more = more };
    }

    static byte[] Bytes(string p) {
        for (int i = 0;; i++) {
            try {
                using (var s = new FileStream(p, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
                    var b = new byte[s.Length];
                    int n = 0, r;
                    while (n < b.Length && (r = s.Read(b, n, b.Length - n)) > 0) n += r;
                    if (n < b.Length) Array.Resize(ref b, n);
                    return b;
                }
            } catch (IOException) {
                if (i >= 5 || !File.Exists(p)) throw;
                Thread.Sleep(60);
            }  // another program is still writing it
        }
    }

    object Read(string p, bool look) {
        var f = new FileInfo(p);
        if (!f.Exists) throw new Exception("noFile|" + f.Name);
        if (f.Length > 16 << 20) throw new Exception("tooBig");
        string text = Decode(Bytes(f.FullName)), old = look ? Seen(f.FullName) : null;
        if (look && old != text) {
            Directory.CreateDirectory(Path.Combine(data, "seen"));
            File.WriteAllText(SeenFile(f.FullName), f.FullName + "\n" + text, new UTF8Encoding(false));
        }
        return new { path = f.FullName, text = text, old = old == text ? null : old };
    }

    // data\seen\ keeps each file as it was last read (first line: its path); comparing with it shows what has changed since
    string SeenFile(string p) {
        using (var h = System.Security.Cryptography.SHA1.Create()) return Path.Combine(
            data, "seen",
            BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(p.ToLowerInvariant()))).Replace("-", "") + ".txt");
    }
    string Seen(string p) {
        string s = SeenFile(p);
        if (!File.Exists(s)) return null;
        string t = File.ReadAllText(s, Encoding.UTF8);
        return t.Substring(t.IndexOf('\n') + 1);
    }
    bool Newer(string p) {
        try {
            string s = Seen(p);
            return s != null && File.Exists(p) && s != Decode(Bytes(p));
        } catch (Exception) { return false; }
    }
    string[] News() {
        string d = Path.Combine(data, "seen");
        if (!Directory.Exists(d)) return new string[0];
        return Directory.GetFiles(d)
            .Select(f => {
                try {
                    using (var r = new StreamReader(f, Encoding.UTF8)) return r.ReadLine();
                } catch (IOException) { return null; }
            })
            .Where(p => p != null && Newer(p))
            .ToArray();
    }

    static string Decode(byte[] b) {  // by byte order mark; without one UTF-8, then Japanese (Shift_JIS) or Chinese (GB18030)
        if (b.Length > 2 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF) return Encoding.UTF8.GetString(b, 3, b.Length - 3);
        if (b.Length > 1 && b[0] == 0xFF && b[1] == 0xFE) return Encoding.Unicode.GetString(b, 2, b.Length - 2);
        if (b.Length > 1 && b[0] == 0xFE && b[1] == 0xFF) return Encoding.BigEndianUnicode.GetString(b, 2, b.Length - 2);
        string u = Strict(b, 65001);
        if (u != null) return u;
        string j = Strict(b, 932), g = Strict(b, 54936);
        if (j != null && (g == null || j.Count(c => c >= 'ぁ' && c <= 'ヺ') * 25 > j.Length)) return j;
        return g ?? j ?? Encoding.UTF8.GetString(b);
    }
    static string Strict(byte[] b, int page) {
        try {
            return Encoding.GetEncoding(page, EncoderFallback.ExceptionFallback, DecoderFallback.ExceptionFallback).GetString(b);
        } catch (DecoderFallbackException) { return null; }
    }

    object Search(string q, string[] files, int no) {
        var l = new List<object>();
        int hitFiles = 0;
        foreach (string p in files) {
            if (no != searchNo) return null;  // more was typed: this search is no longer wanted
            string t;
            try {
                if (new FileInfo(p).Length > 4 << 20) continue;
                t = Decode(Bytes(p));
            } catch (Exception) { continue; }
            if (t.IndexOf(q, StringComparison.OrdinalIgnoreCase) < 0) continue;
            hitFiles++;
            if (l.Count >= 200) continue;
            var lines = new List<object>();
            int count = 0, n = 0;
            foreach (string raw in t.Split('\n')) {
                int at = raw.IndexOf(q, StringComparison.OrdinalIgnoreCase);
                if (at >= 0) {
                    for (int i = at; i >= 0; i = raw.IndexOf(q, i + q.Length, StringComparison.OrdinalIgnoreCase)) count++;
                    if (lines.Count < 3) {
                        int a = Math.Max(0, at - 18);
                        lines.Add(new { n = n, s = (a > 0 ? "…" : "") +
                                                   raw.Substring(a, Math.Min(raw.Length - a, 90 + q.Length)).Trim() });
                    }
                }
                n++;
            }
            l.Add(new { path = p, count = count, lines = lines });
        }
        return new { files = hitFiles, hits = l };
    }

    void Watch(string[] dirs, string file) {
        var want = new HashSet<string>(dirs.Where(Directory.Exists), StringComparer.OrdinalIgnoreCase);
        string own = string.IsNullOrEmpty(file) ? null : Path.GetDirectoryName(file);
        if (own != null && !want.Any(d => (own + "\\").StartsWith(d.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)))
            want.Add("|" + own);  // a leading | means: this folder only
        foreach (string k in watchers.Keys.Where(k => !want.Contains(k)).ToList()) {
            watchers[k].Dispose();
            watchers.Remove(k);
        }
        foreach (string k in want.Where(k => !watchers.ContainsKey(k))) {
            var w = new FileSystemWatcher(
                k.TrimStart('|')) { IncludeSubdirectories = k[0] != '|', InternalBufferSize = 65536,
                                    NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.LastWrite,
                                    SynchronizingObject = this };
            w.Changed += (o, e) => Mark(e.FullPath, false);
            w.Created += (o, e) => Mark(e.FullPath, IsDoc(e.FullPath) || Directory.Exists(e.FullPath));
            w.Deleted += (o, e) => Mark(e.FullPath, true);
            w.Renamed += (o, e) => {
                Mark(e.OldFullPath, true);
                Mark(e.FullPath, true);
            };
            w.Error += (o, e) => Mark("", true);
            w.EnableRaisingEvents = true;
            watchers[k] = w;
        }
    }
    void Mark(string p, bool tree) {
        if (p.Contains("\\.git\\") || p.EndsWith("\\.git") || p.Contains("\\node_modules\\") || p.Contains("\\__pycache__"))
            return;
        if (IsDoc(p))
            changed.Add(p);
        else if (!tree)
            return;
        treeChanged |= tree;
        flush.Stop();
        flush.Start();
    }
    async void Flush() {
        flush.Stop();
        string[] ps = changed.ToArray();
        bool tr = treeChanged;
        changed.Clear();
        treeChanged = false;
        string[] news = await Task.Run(() => ps.Where(Newer).ToArray());
        Post(new { t = "changed", paths = ps, news = news, tree = tr });
    }

    void OnImage(object sender, CoreWebView2WebResourceRequestedEventArgs e) {  // local pictures named in a document
        int at = e.Request.Uri.IndexOf("?p=");
        string p = at < 0 ? "" : Uri.UnescapeDataString(e.Request.Uri.Substring(at + 3)),
               x = Path.GetExtension(p).TrimStart('.').ToLowerInvariant();
        string mime = x == "svg"                                                          ? "image/svg+xml"
                      : x == "jpg"                                                        ? "image/jpeg"
                      : new[] { "png", "jpeg", "gif", "webp", "bmp", "avif" }.Contains(x) ? "image/" + x
                                                                                          : null;
        if (mime != null && File.Exists(p)) {
            try {
                e.Response = web.CoreWebView2.Environment.CreateWebResourceResponse(new MemoryStream(Bytes(p)), 200, "OK",
                                                                                    "Content-Type: " + mime);
                return;
            } catch (Exception) {}
        }
        e.Response = web.CoreWebView2.Environment.CreateWebResourceResponse(null, 404, "Not Found", "");
    }
}
