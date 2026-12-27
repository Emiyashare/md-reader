using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

partial class MainForm : Form {
    const string Host = "app.example", DocHost = "doc.example", AppName = "MD Reader";
    readonly WebView2 web = new WebView2();
    readonly JavaScriptSerializer js = new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 };
    readonly string dir = AppDomain.CurrentDomain.BaseDirectory, data, pipe;
    readonly bool test;
    readonly Dictionary<string, FileSystemWatcher> watchers =
        new Dictionary<string, FileSystemWatcher>(StringComparer.OrdinalIgnoreCase);
    readonly HashSet<string> changed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    readonly System.Windows.Forms.Timer flush = new System.Windows.Forms.Timer { Interval = 180 };
    bool treeChanged, ready;
    int strip = 3;
    volatile int searchNo;
    string pending, fileName;
    Dictionary<string, object> words =
        new Dictionary<string, object>();  // titles and dialog texts in the chosen language, sent by the page

    public MainForm(string open, string pipe, string testDir) {
        pending = open;
        this.pipe = pipe;
        test = testDir != null;
        data = testDir ?? DataDir(dir);
        Directory.CreateDirectory(data);
        Text = AppName;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        Dictionary<string, object> w = LoadJson(Path.Combine(data, "window.json"));
        BackColor = ToColor(Str(w, "frame") ?? "#ECEFF3");
        float k;
        using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) k = g.DpiX / 96f;
        Icon = new Icon(Assembly.GetExecutingAssembly().GetManifestResourceStream("app.ico"),
                        new Size((int)(32 * k), (int)(32 * k)));
        strip = (int)(3 * k);
        MinimumSize = new Size((int)(560 * k), (int)(420 * k));
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        var size = new Size(Math.Min((int)(1280 * k), area.Width * 94 / 100), Math.Min((int)(860 * k), area.Height * 94 / 100));
        var b = new Rectangle(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width,
                              size.Height);
        if (w.ContainsKey("w")) {
            var s = new Rectangle(Int(w, "x"), Int(w, "y"), Int(w, "w"), Int(w, "h"));
            if (Screen.AllScreens.Any(c => {
                    Rectangle i = Rectangle.Intersect(c.WorkingArea, s);
                    return i.Width > 200 && i.Height > 120;
                }))
                b = s;
        }
        if (test) {
            ShowInTaskbar = false;
            b = new Rectangle(-6000, 0, (int)(1280 * k), (int)(800 * k));
        }
        Bounds = b;
        if (!test && w.ContainsKey("max") && (bool)w["max"]) WindowState = FormWindowState.Maximized;
        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = BackColor;
        Controls.Add(web);
        FitFrame();
        flush.Tick += delegate { Flush(); };
        new Thread(Listen) { IsBackground = true }.Start();
        Load += delegate { Start(); };
    }

    protected override bool ShowWithoutActivation {
        get { return test; }
    }

    static string DataDir(string dir) {  // beside the program; in the user's profile when that folder cannot be written to
        string d = Path.Combine(dir, "data"), probe = Path.Combine(d, "write.test");
        try {
            Directory.CreateDirectory(d);
            File.WriteAllText(probe, "");
            File.Delete(probe);
            return d;
        } catch (UnauthorizedAccessException) {
        } catch (IOException) {}
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MdReader");
    }

    string Language() {
        string s = Str(LoadJson(Path.Combine(data, "state.json")), "lang");
        return s == "zh" ? "zh-CN" : s == "ja" ? "ja" : s == "en" ? "en-US" : CultureInfo.CurrentUICulture.Name;
    }
    string Word(string key, string otherwise) { return Str(words, key) ?? otherwise; }
    void Retitle() {
        string app = Word("app", AppName);
        Text = string.IsNullOrEmpty(fileName) ? app : fileName + " - " + app;
    }

    async void Start() {
        try {
            var opt = new CoreWebView2EnvironmentOptions(
                test ? "--remote-debugging-port=9377 --disable-features=CalculateNativeWinOcclusion" : null, Language());
            await web.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, Path.Combine(data, "web"), opt));
        } catch (Exception x) {
            string l = Language(), url = "https://developer.microsoft.com/microsoft-edge/webview2/";
            MessageBox.Show((l.StartsWith("zh") ? "窗口组件 WebView2 起不来，可以从微软的网站装上它："
                             : l.StartsWith("ja")
                                 ? "WebView2 を起動できませんでした。Microsoft のサイトからインストールできます："
                                 : "WebView2 did not start. You can install it from Microsoft: ") +
                                url + "\n\n" + x.Message,
                            AppName);
            Close();
            return;
        }
        CoreWebView2 c = web.CoreWebView2;
        CoreWebView2Settings s = c.Settings;
        s.IsStatusBarEnabled = false;
        s.IsZoomControlEnabled = false;
        s.AreBrowserAcceleratorKeysEnabled = false;
        s.AreDevToolsEnabled = test;
        s.IsNonClientRegionSupportEnabled = true;  // the page marks its title bar with app-region: drag
        c.SetVirtualHostNameToFolderMapping(Host, Path.Combine(dir, "ui"), CoreWebView2HostResourceAccessKind.DenyCors);
        c.AddWebResourceRequestedFilter("https://" + DocHost + "/*", CoreWebView2WebResourceContext.Image);
        c.WebResourceRequested += OnImage;
        c.WebMessageReceived += OnMessage;
        c.NavigationStarting += (o, e) => {
            if (!e.Uri.StartsWith("https://" + Host + "/")) {
                e.Cancel = true;
                External(e.Uri);
            }
        };
        c.NewWindowRequested += (o, e) => {
            e.Handled = true;
            External(e.Uri);
        };
        c.ContextMenuRequested += (o, e) => {  // the built-in menu is for text boxes; the page draws its own everywhere else
            for (int i = e.MenuItems.Count - 1; i >= 0; i--)
                if (!(new[] { "cut", "copy", "paste", "selectAll" }).Contains(e.MenuItems[i].Name)) e.MenuItems.RemoveAt(i);
            if (!e.ContextMenuTarget.IsEditable || e.MenuItems.Count == 0) e.Handled = true;
        };
        c.Navigate("https://" + Host + "/index.html");
    }

    // ── Messages: the page sends {id, t, …} and gets {id, r} or {id, err} back; what the host says on its own has no id ──
    void Post(object o) {
        if (web.CoreWebView2 != null) web.CoreWebView2.PostWebMessageAsJson(js.Serialize(o));
    }

    async void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
        var q = js.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
        object id;
        q.TryGetValue("id", out id);
        object r = null;
        string err = null;
        try {
            switch (Str(q, "t")) {
            case "init":
                string st = Path.Combine(data, "state.json");
                r = new { state = File.Exists(st) ? File.ReadAllText(st, Encoding.UTF8) : null,
                          max = WindowState == FormWindowState.Maximized, lang = CultureInfo.CurrentUICulture.Name };
                ready = true;
                if (pending != null) {
                    string p0 = pending;
                    pending = null;
                    BeginInvoke(new Action(() => Open(p0)));
                }
                break;
            case "list": {
                string p = Str(q, "root");
                r = await Task.Run(() => List(p));
                break;
            }
            case "read": {
                string p = Str(q, "path");
                bool look = q.ContainsKey("look");
                r = await Task.Run(() => Read(p, look));
                break;
            }
            case "news": r = await Task.Run(() => News()); break;
            case "search": {
                string k = Str(q, "q");
                string[] fs = Strs(q, "files");
                int no = ++searchNo;
                r = await Task.Run(() => Search(k, fs, no));
                break;
            }
            case "watch": Watch(Strs(q, "dirs"), Str(q, "file")); break;
            case "drop": {
                var l = new List<object>();
                foreach (object o in e.AdditionalObjects) {
                    var f = o as CoreWebView2File;
                    if (f != null) l.Add(new { path = f.Path, dir = Directory.Exists(f.Path) });
                }
                r = l;
                break;
            }
            case "pickFile":
                using (var d = new OpenFileDialog { Filter = Word("docs", "Documents") + "|*.md;*.markdown;*.txt|" +
                                                             Word("all", "All files") + "|*.*",
                                                    Title = Word("pickFiles", "Open files"), Multiselect = true }) r =
                    d.ShowDialog(this) == DialogResult.OK ? d.FileNames : new string[0];
                break;
            case "pickFolder": r = FolderPicker.Show(Handle, Word("openDir", "Open folder")); break;
            case "save": Write(Path.Combine(data, "state.json"), Str(q, "json")); break;
            case "words":
                words = q;
                Retitle();
                break;
            case "title":
                fileName = Str(q, "name");
                Retitle();
                break;
            case "theme":
                BackColor = ToColor(Str(q, "frame"));
                web.DefaultBackgroundColor = BackColor;
                int dark = (bool)q["dark"] ? 1 : 0;
                DwmSetWindowAttribute(Handle, 20, ref dark, 4);
                break;
            case "copy":
                if (test)
                    Write(Path.Combine(data, "copied.txt"), Str(q, "text"));
                else
                    Clipboard.SetDataObject(Str(q, "text"), true, 10, 50);
                break;
            case "external": External(Str(q, "url")); break;
            case "reveal": Process.Start("explorer.exe", "/select,\"" + Str(q, "path") + "\""); break;
            case "register":
                Register();
                if (!test)
                    Process.Start(new ProcessStartInfo("ms-settings:defaultapps?registeredAppUser=" +
                                                       Uri.EscapeDataString(AppName)) { UseShellExecute = true });
                break;
            case "min": WindowState = FormWindowState.Minimized; break;
            case "max":
                WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
                break;
            case "close": Close(); return;
            }
        } catch (Exception x) { err = x.Message; }
        if (id != null) Post(new { id = id, r = r, err = err });
    }

    void Open(string p) {
        if (string.IsNullOrEmpty(p)) return;
        if (!ready) {
            pending = p;
            return;
        }
        Post(new { t = "open", path = p, dir = Directory.Exists(p) });
    }

    void Listen() {  // a second start sends its path here and ends
        while (true) {
            try {
                using (var s = new NamedPipeServerStream(pipe, PipeDirection.In, 1)) {
                    s.WaitForConnection();
                    string p;
                    using (var r = new StreamReader(s, Encoding.UTF8)) p = r.ReadToEnd().Trim();
                    BeginInvoke(new Action(() => {
                        if (!test) {
                            if (WindowState == FormWindowState.Minimized) ShowWindow(Handle, 9);
                            Activate();
                            SetForegroundWindow(Handle);
                        }
                        Open(p);
                    }));
                }
            } catch (IOException) { Thread.Sleep(200); } catch (InvalidOperationException) {
                return;
            }
        }
    }

    static void External(string u) {
        if (u != null && (u.StartsWith("https://") || u.StartsWith("http://") || u.StartsWith("mailto:")))
            Process.Start(new ProcessStartInfo(u) { UseShellExecute = true });
    }

    void Register() {  // offers itself for .md and .txt; which program is the default is chosen in Windows settings
        const string id = "MdReader.Document", cap = @"Software\MdReader\Capabilities";
        string exe = Application.ExecutablePath;
        RegistryKey u = Registry.CurrentUser;
        Set(u, @"Software\Classes\" + id, "", Word("docType", "Markdown document"));
        Set(u, @"Software\Classes\" + id + @"\DefaultIcon", "", "\"" + exe + "\",0");
        Set(u, @"Software\Classes\" + id + @"\shell\open\command", "", "\"" + exe + "\" \"%1\"");
        Set(u, cap, "ApplicationName", Word("app", AppName));
        Set(u, cap, "ApplicationDescription", Word("about", "Reads .md and .txt documents"));
        Set(u, @"Software\RegisteredApplications", AppName, cap);
        foreach (string x in new[] { ".md", ".markdown", ".txt" }) {
            Set(u, cap + @"\FileAssociations", x, id);
            using (RegistryKey k = u.CreateSubKey(@"Software\Classes\" + x + @"\OpenWithProgids"))
                k.SetValue(id, new byte[0], RegistryValueKind.None);
        }
        SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
    }
    static void Set(RegistryKey r, string path, string name, string v) {
        using (RegistryKey k = r.CreateSubKey(path)) k.SetValue(name, v);
    }

    // ── The window: no system title bar; Windows still draws the shadow, the corners and the other three edges, a thin strip on
    // top resizes ──
    int Metric(int i) {
        try {
            return GetSystemMetricsForDpi(i, GetDpiForWindow(Handle));
        } catch (EntryPointNotFoundException) { return GetSystemMetrics(i); }
    }
    int Edge {
        get { return Metric(33) + Metric(92); }
    }
    void FitFrame() {
        int t = WindowState == FormWindowState.Maximized ? 0 : strip;
        if (Padding.Top != t) Padding = new Padding(0, t, 0, 0);
    }
    bool placing;  // Windows has already placed the window; WinForms would add a title bar height again on every restore
    protected override void SetBoundsCore(int x, int y, int w, int h, BoundsSpecified b) {
        if (!placing) base.SetBoundsCore(x, y, w, h, b);
    }

    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x47 || m.Msg == 0x05) {
            bool was = placing;
            placing = true;
            base.WndProc(ref m);
            placing = was;
            return;
        }                                                // WM_WINDOWPOSCHANGED、WM_SIZE
        if (m.Msg == 0x83 && m.WParam != IntPtr.Zero) {  // WM_NCCALCSIZE
            int top = Marshal.ReadInt32(m.LParam, 4);
            base.WndProc(ref m);
            Marshal.WriteInt32(m.LParam, 4, top + (IsZoomed(Handle) ? Edge : 0));
            m.Result = IntPtr.Zero;
            return;
        }
        if (m.Msg == 0x84) {  // WM_NCHITTEST: only the strip on top is not covered by the page
            base.WndProc(ref m);
            if (m.Result == (IntPtr)1) m.Result = (IntPtr)(IsZoomed(Handle) ? 2 : 12);
            return;
        }
        if (m.Msg == 0x02E0) {  // WM_DPICHANGED
            var r = (RECT)Marshal.PtrToStructure(m.LParam, typeof(RECT));
            SetWindowPos(Handle, IntPtr.Zero, r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top, 0x14);
            return;
        }
        base.WndProc(ref m);
    }
    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, 0x37);
    }  // applies the frame above right away
    protected override void OnResize(EventArgs e) {
        base.OnResize(e);
        if (web == null) return;
        bool min = WindowState == FormWindowState.Minimized;
        if (web.CoreWebView2 != null)
            web.CoreWebView2.MemoryUsageTargetLevel =
                min ? CoreWebView2MemoryUsageTargetLevel.Low
                    : CoreWebView2MemoryUsageTargetLevel.Normal;  // less memory while minimized
        if (min) return;
        FitFrame();
        if (ready) Post(new { t = "win", max = WindowState == FormWindowState.Maximized });
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        Rectangle b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        if (!test)
            Write(Path.Combine(data, "window.json"),
                  js.Serialize(new { x = b.X, y = b.Y, w = b.Width, h = b.Height, max = WindowState == FormWindowState.Maximized,
                                     frame = ColorTranslator.ToHtml(Color.FromArgb(BackColor.R, BackColor.G, BackColor.B)) }));
        base.OnFormClosing(e);
    }

    // ── Helpers ──
    Dictionary<string, object> LoadJson(string p) {
        try {
            return js.Deserialize<Dictionary<string, object>>(File.ReadAllText(p, Encoding.UTF8));
        } catch (Exception) { return new Dictionary<string, object>(); }
    }
    static void Write(string p, string s) {
        string t = p + ".tmp";
        File.WriteAllText(t, s, new UTF8Encoding(false));
        if (File.Exists(p))
            File.Replace(t, p, null);
        else
            File.Move(t, p);
    }
    static string Str(Dictionary<string, object> q, string k) {
        object v;
        return q.TryGetValue(k, out v) ? v as string : null;
    }
    static int Int(Dictionary<string, object> q, string k) {
        object v;
        return q.TryGetValue(k, out v) ? Convert.ToInt32(v) : 0;
    }
    static string[] Strs(Dictionary<string, object> q, string k) {
        object v;
        q.TryGetValue(k, out v);
        var a = v as System.Collections.ArrayList;
        return a == null ? new string[0] : a.Cast<object>().OfType<string>().ToArray();
    }
    static Color ToColor(string s) {
        try {
            return ColorTranslator.FromHtml(s);
        } catch (Exception) { return Color.FromArgb(0xEC, 0xEF, 0xF3); }
    }

    [StructLayout(LayoutKind.Sequential)]
    struct RECT {
        public int Left, Top, Right, Bottom;
    }
    [DllImport("user32.dll")]
    static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")]
    static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")]
    static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("user32.dll")]
    static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
    [DllImport("user32.dll")]
    static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")]
    static extern int GetSystemMetricsForDpi(int i, uint dpi);
    [DllImport("user32.dll")]
    static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int n);
    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(int e, uint f, IntPtr a, IntPtr b);
}
