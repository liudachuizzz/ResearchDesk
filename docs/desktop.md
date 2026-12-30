# Windows 桌面版

[首页](../README.md) · [读论文和翻译](guide.md) · [数据边界](architecture.md)

## 使用现成的程序

将 `ResearchDesk.exe` 放在可写且空间充足的磁盘上。双击图标就能进入工作台，不必打开终端。再次启动同一个资料库会切回原窗口。

例如将程序放在 `D:\ResearchDeskApp\ResearchDesk.exe`，资料库会使用 `D:\ResearchDeskData`。程序放在其他名字的目录时，默认使用该目录下的 `ResearchDeskData`。也可用环境变量 `RESEARCHDESK_HOME` 指定资料目录。已有资料库请先备份，切勿把资料放到代码仓库。

- 首次打开会在资料目录的 `cache\desktop` 解包运行文件。后续复用同一版本。浏览器组件的用户数据放在 `cache\webview`，默认下载目录为 `exports`。
- 需要 Windows x64、.NET Framework 4.8 和 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。程序自带阅读所需的 Python 和前端资源。Codex、Tesseract 和训练环境按需另装。
- 窗口仅连接它自己启动的本地服务。默认端口为 `8726`，被占用时自动选用另一个回环端口。关闭窗口会先等待笔记保存。正在翻译时可先选择停止，保留已完成页。运行中的训练任务由各自的管理进程负责。
- 更新程序前请关闭旧窗口，保留资料目录，替换原位置的 EXE。需要清理旧版缓存时请退出程序，核对缓存路径，只处理对应版本的解包目录，保留资料和账号目录。

## 从源代码构建

在 Windows x64 安装 Python 3.13 x64、Node.js 24 和 .NET Framework 4.8。使用 PowerShell 在仓库根目录执行以下命令。如果已有安装好 `requirements.lock` 的虚拟环境，可跳过前两行。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.lock
npm ci
.\.venv\Scripts\python.exe scripts\build_desktop.py
.\.venv\Scripts\python.exe scripts\smoke_desktop.py
.\desktop\CreateShortcut.ps1
```

[打包脚本](../scripts/build_desktop.py)默认输出到仓库旁的 `ResearchDeskApp\ResearchDesk.exe`。首次构建会下载并校验嵌入式 CPython 和 WebView2 SDK。脚本从锁定版本的依赖清单收集文件，核对安装包记录中的哈希，打包服务器代码、浏览器资源与许可说明。本地构建没有代码签名。请仅打开可信来源或自行构建的程序。

[验收脚本](../scripts/smoke_desktop.py)在临时资料库中检查首次和再次启动、端口冲突、保存和关闭，再用随程序打包的 Python 检查中文、公式和左右对照 PDF。脚本不连接外部模型。

[快捷方式脚本](../desktop/CreateShortcut.ps1)只创建或刷新当前用户桌面上的 `ResearchDesk.lnk`。遇到指向其他程序的同名快捷方式会停止。若系统限制 PowerShell 脚本，也可右键 EXE，在 Windows 中选择「发送到 → 桌面快捷方式」。
