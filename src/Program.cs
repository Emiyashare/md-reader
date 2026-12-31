// MD Reader: the window is a WebView2 showing ui\, what it remembers is in data\.
// Built by build.ps1 with the compiler that comes with Windows, so the language stops at C# 5.
using System;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly:AssemblyTitle("MD Reader")]
[assembly:AssemblyProduct("MD Reader")]
[assembly:AssemblyVersion("1.1.0.0")]

static class Program {
    [DllImport("user32.dll")]
    static extern bool AllowSetForegroundWindow(int pid);

    [STAThread]
    static void Main(string[] args) {
        string open = args.FirstOrDefault(a => !a.StartsWith("--")), test = args.FirstOrDefault(a => a.StartsWith("--test="));
        if (test != null) test = test.Substring(7);
        if (open != null) {
            try {
                open = Path.GetFullPath(open);
            } catch (Exception) { open = null; }
        }
        string pipe = "MdReader.Open" + (test == null ? "" : ".test");
        bool first;
        using (new Mutex(true, "Local\\" + pipe, out first)) {
            if (!first) {
                Send(pipe, open ?? "");
                return;
            }  // already open: hand the file to that window
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm(open, pipe, test));
        }
    }

    static void Send(string pipe, string path) {
        AllowSetForegroundWindow(-1);
        try {
            using (var c = new NamedPipeClientStream(".", pipe, PipeDirection.Out)) {
                c.Connect(3000);
                byte[] b = Encoding.UTF8.GetBytes(path);
                c.Write(b, 0, b.Length);
            }
        } catch (Exception) {}
    }
}
