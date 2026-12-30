using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace ResearchDesk {
    static class WebShell {
        // Resolve WebView2 managed dependencies only after the launcher registers
        // its resolver and has verified and extracted this version's runtime.
        [MethodImpl(MethodImplOptions.NoInlining)]
        public static async Task Open(MainWindow form, string runtime, Task<Uri> service) {
            CoreWebView2Environment.SetLoaderDllFolderPath(runtime);
            var view = new WebView2 {
                Dock = DockStyle.Fill, Visible = false, DefaultBackgroundColor = Color.FromArgb(246, 248, 248)
            };
            form.Controls.Add(view);
            view.BringToFront();
            var profile = Path.Combine(Launcher.Home, "cache", "webview");
            var environment = await CoreWebView2Environment.CreateAsync(null, profile);
            if (form.IsDisposed) return;
            await view.EnsureCoreWebView2Async(environment);
            var origin = await service;
            if (form.IsDisposed) return;
            var web = view.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Profile.IsGeneralAutofillEnabled = false;
            web.Profile.IsPasswordAutosaveEnabled = false;
            web.Profile.DefaultDownloadFolderPath = Path.Combine(Launcher.Home, "exports");

            var ready = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            TaskCompletionSource<string> answer = null;
            bool confirmed = false;
            Func<string, bool> local = delegate(string value) {
                Uri uri;
                return Uri.TryCreate(value, UriKind.Absolute, out uri) && uri.Scheme == origin.Scheme
                    && uri.Host == origin.Host && uri.Port == origin.Port && uri.UserInfo.Length == 0;
            };
            web.NewWindowRequested += (s, e) => {
                e.Handled = true;
                if (e.IsUserInitiated) ExternalLink(e.Uri);
            };
            web.NavigationStarting += (s, e) => {
                if (local(e.Uri)) return;
                e.Cancel = true;
                if (e.IsUserInitiated) ExternalLink(e.Uri);
            };
            web.NavigationCompleted += (s, e) => {
                if (!e.IsSuccess && form.Starting)
                    ready.TrySetException(new IOException("本地页面加载失败，请重新打开。"));
            };
            web.WebMessageReceived += (s, e) => {
                if (!local(e.Source)) return;
                string message;
                try { message = e.TryGetWebMessageAsString(); }
                catch (ArgumentException) { return; }
                if (message == "ready") ready.TrySetResult(true);
                if (answer != null && (message == "saved" || message == "busy" || message == "unsaved"))
                    answer.TrySetResult(message);
            };
            web.WindowCloseRequested += (s, e) => form.BeginInvoke(new Action(form.Close));
            form.FormClosing += async (s, e) => {
                if (confirmed || form.Starting || e.CloseReason == CloseReason.WindowsShutDown) return;
                e.Cancel = true;
                if (answer != null) return;
                answer = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
                view.Enabled = false;
                string result = "unsaved";
                try {
                    web.PostWebMessageAsString("prepare-close");
                    if (await Task.WhenAny(answer.Task, Task.Delay(6000)) == answer.Task)
                        result = await answer.Task;
                } catch (InvalidOperationException) { }
                  catch (System.Runtime.InteropServices.COMException) { }
                if (form.IsDisposed) return;
                if (result == "saved" || (!Launcher.Testing && MessageBox.Show(form,
                    result == "busy" ? "还有请求正在处理。现在退出可能收不到结果。仍要退出吗？" :
                    "尚未确认所有改动已经保存。建议返回工作台检查保存状态。仍要退出吗？",
                    "ResearchDesk", MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
                    MessageBoxDefaultButton.Button2) == DialogResult.Yes)) {
                    confirmed = true;
                    if (Launcher.Testing) Environment.ExitCode = 0;
                    form.BeginInvoke(new Action(form.Close));
                } else if (Launcher.Testing) {
                    Launcher.Failure(new IOException("未能确认保存状态。"));
                    form.Dispose();
                } else {
                    answer = null;
                    view.Enabled = true;
                    view.Focus();
                }
            };
            web.ProcessFailed += (s, e) => {
                if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited &&
                    e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited) return;
                if (form.Starting) ready.TrySetException(new IOException("WebView2 进程已退出。"));
                else if (!form.IsDisposed && !confirmed) {
                    confirmed = true;
                    form.BeginInvoke(new Action(() => {
                        Launcher.Failure(new IOException("阅读窗口意外退出，请重新打开应用。"));
                        form.Close();
                    }));
                }
            };
            web.Navigate(origin.AbsoluteUri);
            // Chromium defers rendering hidden controls on some runtime versions.
            view.Visible = true;
            if (await Task.WhenAny(ready.Task, Task.Delay(60000)) != ready.Task)
                throw new IOException("文献库加载超时。请检查应用和资料目录。");
            await ready.Task;
            if (form.IsDisposed) return;
            form.Starting = false;
            view.Focus();
            if (Launcher.Testing) form.BeginInvoke(new Action(form.Close));
        }

        static void ExternalLink(string link) {
            Uri uri;
            if (!Uri.TryCreate(link, UriKind.Absolute, out uri) ||
                (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp)
                || uri.UserInfo.Length != 0 || String.IsNullOrWhiteSpace(uri.Host)) return;
            try {
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
            } catch (System.ComponentModel.Win32Exception) {
                MessageBox.Show("请先设置默认浏览器。", "ResearchDesk");
            }
        }
    }
}
