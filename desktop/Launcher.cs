// Windows x64 bootstrapper. Only framework assemblies are needed before unpacking.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ResearchDesk {
    static class Launcher {
        [DllImport("user32.dll")]
        static extern bool AllowSetForegroundWindow(int processId);

        internal static string Home;
        internal static bool Testing;

        static string Digest(Stream input) {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
        }

        static string DataDirectory() {
            var custom = Environment.GetEnvironmentVariable("RESEARCHDESK_HOME");
            if (!String.IsNullOrWhiteSpace(custom)) return Path.GetFullPath(custom);
            var here = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
            // The packaged app and a source checkout are siblings by default.
            if (here.Name.Equals("ResearchDeskApp", StringComparison.OrdinalIgnoreCase) && here.Parent != null)
                here = here.Parent;
            return Path.Combine(here.FullName, "ResearchDeskData");
        }

        static void PrepareEnvironment() {
            Home = new DirectoryInfo(DataDirectory()).FullName;
            string temp = Directory.CreateDirectory(Path.Combine(Home, "tmp")).FullName;
            Directory.CreateDirectory(Path.Combine(Home, "exports"));
            Environment.SetEnvironmentVariable("RESEARCHDESK_HOME", Home);
            foreach (string name in new [] {"TMP", "TEMP", "TMPDIR"})
                Environment.SetEnvironmentVariable(name, temp);
            foreach (string name in new [] {"PIP_CACHE_DIR", "HF_HOME", "MPLCONFIGDIR", "npm_config_cache"})
                Environment.SetEnvironmentVariable(name, Path.Combine(Home, "cache",
                    name == "HF_HOME" ? "hf" : name == "PIP_CACHE_DIR" ? "pip" :
                    name == "MPLCONFIGDIR" ? "matplotlib" : "npm"));
        }

        static bool Complete(string dir) {
            foreach (var file in new [] {".complete", "python.exe", "python313.dll", "python313.zip",
                    @"server\desktop.py", @"dist\index.html", "WebView2Loader.dll",
                    "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll"})
                if (!File.Exists(Path.Combine(dir, file))) return false;
            return File.ReadAllText(Path.Combine(dir, ".complete")) == Build.Payload;
        }

        internal static string Unpack() {
            string cache = Directory.CreateDirectory(Path.Combine(Home, "cache", "desktop")).FullName;
            string dest = Path.Combine(cache, Build.Payload.Substring(0, 20));
            if (Complete(dest)) return dest;
            string staging = Path.Combine(cache, "extract-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(staging);
            try {
                using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream("runtime.zip")) {
                    if (input == null || Digest(input) != Build.Payload)
                        throw new InvalidDataException("应用文件不完整，请重新复制完整的 ResearchDesk.exe。");
                    input.Position = 0;
                    using (var zip = new ZipArchive(input, ZipArchiveMode.Read)) {
                        foreach (var entry in zip.Entries) {
                            string output = Path.GetFullPath(Path.Combine(staging, entry.FullName));
                            if (!output.StartsWith(staging + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                                throw new InvalidDataException("无效的运行文件路径。");
                            Directory.CreateDirectory(Path.GetDirectoryName(output));
                            entry.ExtractToFile(output);
                        }
                    }
                }
                File.WriteAllText(Path.Combine(staging, ".complete"), Build.Payload);
                if (Directory.Exists(dest)) {
                    // Never delete a pre-existing directory, including an incomplete installation.
                    Directory.Move(dest, dest + "-incomplete-" + Guid.NewGuid().ToString("N"));
                }
                Directory.Move(staging, dest);
                return dest;
            } finally {
                if (Directory.Exists(staging)) Directory.Delete(staging, true);
            }
        }

        internal static void Failure(Exception error) {
            Environment.ExitCode = 1;
            Exception cause = error.GetBaseException();
            string text = cause.Message + "\n" + cause.GetType().Name;
            if (Testing) {
                try { File.WriteAllText(Path.Combine(Home, "tmp", "startup-error.txt"), text); }
                catch (IOException) { }
            } else {
                MessageBox.Show("无法打开科研工作台。\n\n" + text + "\n\n资料目录\n" + Home,
                    "ResearchDesk", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        [STAThread]
        static void Main(string[] args) {
            Testing = Array.IndexOf(args, "--smoke-test") >= 0;
            Environment.ExitCode = Testing ? 1 : 0;
            try {
                PrepareEnvironment();
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                string key = Digest(new MemoryStream(Encoding.UTF8.GetBytes(
                    Home.TrimEnd('\\').ToUpperInvariant()))).Substring(0, 24);
                bool first;
                using (var signal = new EventWaitHandle(false, EventResetMode.AutoReset,
                        @"Local\ResearchDesk-" + key, out first)) {
                    if (!first) {
                        if (Testing) { Environment.ExitCode = 2; return; }
                        var current = Process.GetCurrentProcess();
                        foreach (var app in Process.GetProcessesByName(current.ProcessName)) {
                            try {
                                if (app.Id != current.Id && app.MainModule.FileName == Application.ExecutablePath)
                                    AllowSetForegroundWindow(app.Id);
                            } catch (InvalidOperationException) { }
                              catch (System.ComponentModel.Win32Exception) { }
                            finally { app.Dispose(); }
                        }
                        signal.Set();
                        return;
                    }
                    using (var window = new MainWindow(signal)) Application.Run(window);
                }
            } catch (Exception ex) { Failure(ex); }
        }
    }

    sealed class MainWindow : Form {
        readonly Label status = new Label();
        readonly System.Windows.Forms.Timer focus = new System.Windows.Forms.Timer { Interval = 240 };
        readonly LocalService service = new LocalService();
        internal bool Starting = true;

        public MainWindow(EventWaitHandle signal) {
            Text = "ResearchDesk · 科研工作台";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Color.FromArgb(246, 248, 248);
            Font = new Font("Microsoft YaHei UI", 10);
            AutoScaleMode = AutoScaleMode.Dpi;
            StartPosition = FormStartPosition.CenterScreen;
            Rectangle area = Screen.FromPoint(Cursor.Position).WorkingArea;
            MinimumSize = new Size(Math.Min(area.Width, 780), Math.Min(area.Height, 540));
            Size = new Size(Math.Min((int)(area.Width * .9), 1750), Math.Min((int)(area.Height * .92), 1160));
            if (area.Width < 1450 || area.Height < 950) WindowState = FormWindowState.Maximized;
            if (Launcher.Testing) { Opacity = 0; ShowInTaskbar = false; WindowState = FormWindowState.Normal; }
            status.Dock = DockStyle.Fill;
            status.TextAlign = ContentAlignment.MiddleCenter;
            status.ForeColor = Color.FromArgb(13, 103, 87);
            status.Text = "ResearchDesk\n\n正在准备本地阅读环境…";
            Controls.Add(status);
            focus.Tick += delegate {
                if (!signal.WaitOne(0)) return;
                if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                BringToFront();
                Activate();
            };
            focus.Start();
        }

        protected override async void OnShown(EventArgs e) {
            base.OnShown(e);
            try {
                string runtime = await Task.Run(() => Launcher.Unpack());
                if (IsDisposed) return;
                status.Text = "ResearchDesk\n\n正在打开文献库…";
                AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs req) {
                    var name = new AssemblyName(req.Name).Name;
                    if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms")
                        return null;
                    return Assembly.LoadFrom(Path.Combine(runtime, name + ".dll"));
                };
                var url = service.Start(runtime);
                await WebShell.Open(this, runtime, url);
            } catch (Exception ex) {
                if (!IsDisposed) { Launcher.Failure(ex); Dispose(); }
            }
        }

        protected override void Dispose(bool disposing) {
            if (disposing) {
                focus.Dispose();
                service.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    sealed class LocalService : IDisposable {
        Process process;
        public async Task<Uri> Start(string dir) {
            var options = new ProcessStartInfo(Path.Combine(dir, "python.exe"), "-B -X utf8 -m server.desktop") {
                WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            process = Process.Start(options);
            process.BeginErrorReadLine();
            var line = process.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(line, Task.Delay(60000)) != line)
                throw new TimeoutException("本地服务未响应。请检查可用空间，再重新启动。");
            string ready = await line;
            int port;
            if (ready == null || !ready.StartsWith("READY ", StringComparison.Ordinal) ||
                    !Int32.TryParse(ready.Substring(6), out port) || port < 1 || port > 65535)
                throw new IOException("本地服务启动失败。请检查资料目录权限、可用空间和端口设置。");
            return new Uri("http://127.0.0.1:" + port + "/");
        }
        public void Dispose() {
            if (process == null) return;
            try {
                process.StandardInput.Close();
                // The server handles EOF, including an unexpected window exit.
                // Training supervisors and external browser sessions are independent.
                process.WaitForExit(2500);
            } finally {
                process.Dispose();
                process = null;
            }
        }
    }
}
