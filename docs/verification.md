# ResearchDesk 测试与验证

[首页](../README.md) · [使用手册](guide.md) · [数据流](architecture.md)

测试使用临时目录、合成 PDF、虚构题录和本机回环 SSH 服务。无需上传论文、登录真实模型账号或租用 GPU。

## 可重复的检查

| 范围 | 检查内容 |
| --- | --- |
| 资料隔离 | 新库没有论文、索引或关系。重复启动保留原课题、笔记、译文和关系。 |
| 演示 | 检查示例中的题录均为虚构，关系端点、标签位置有效，重复打开不会继承上次的修改。 |
| 导入 | 上传、全文搜索、重复导入、DOI 归一化、跨课题关联和资料备份。 |
| 整理 | 年份口径、关键词、聚焦关系、方向筛选、循环引用布局与 Markdown 导出。 |
| 阅读 | 双栏、表格、公式、矢量与位图标签、图像发送授权、校订恢复、中文与并排 PDF 导出。 |
| 模型与实验 | 账号隔离、推理强度、跨文献翻译队列、代码差异、训练日志和本机 SSH/SFTP。 |

在 Python 虚拟环境中执行以下命令。

```sh
python -m pip install -r requirements-dev.txt
npm ci
npm run build
npm test
python -m pip check
ruff check server scripts tests
ruff format --check server scripts tests
npx prettier --check src "tests/*.test.js" desktop/icon.mjs package.json vite.config.js
```

桌面包的构建和独立运行测试见 [Windows 桌面版说明](desktop.md)。启动测试使用独立的空资料库，模拟端口冲突，检查首次和重复启动。再用内置解释器导入合成 PDF 并导出左右对照页。

## 浏览器验证

在独立测试资料目录启动工作台，用空白文献库打开示例，修改连线名称、退出再进入，确认连线复原。随后从首页一次选择两份合成 PDF，确认每篇各索引两页。从「偏好设置」再次打开示例，修改题名并切换图谱。退出后比对前后的题录、页面索引和两份原文件，确认全部一致。

## 适用范围

本地模拟请求可以验证数据范围和错误处理。模型译文的专业准确度、不同 PDF 字体和版式、真实 SSH 主机权限与费用仍需分别核对。测试结果不代表第三方服务的可用性。
