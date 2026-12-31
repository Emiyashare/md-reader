# MD 阅读器

文档：[English](README.md) / **中文** / [日本語](README.ja.md)

在 Windows 上看本机 Markdown 和 txt 文档的小程序。标题、表格、列表、代码都排成正常的页面；文件在别的程序里改了，屏幕上马上跟着变，并标出改在哪里。

![正在看一份文档：刚改过的一行旁边有红线，看过以后又改了的文件带红点](docs/zh-light.png)

## 能做什么

- **直接打开整个文件夹。** 文件夹留在左边的列表里，新建、改名、删除都自动跟上，不用导入。
- **标出改动。** 开着的文档被改了，改过的段落旁边画一道红线；看过以后又改了的文件，在列表里带红点。
- **几个文件连着看。** 按住 Ctrl 或 Shift 多选，可以排在一页里连着看，也可以一次复制全部内容。
- **搜文件名和内容**，范围是所有打开的文件夹；也可以只在当前这一页里找。
- **看得到字数。** 文件名后面就是当前文档的字数，英文按单词算。
- **复制时带出处。** 选中文字点右键，可以连文件名和行号一起复制。
- **中文、日文都认得准。** 紧挨着汉字、假名的加粗能正常显示；GB18030、Shift_JIS、UTF-16 编码的文件不会乱码。
- **样子可以调。** 字号、行宽、黑体或宋体、浅色或深色；界面有中文、英文、日文。

它只看不改，不会动你的文档。

![深色外观和搜索结果](docs/zh-dark.png)

## 安装

1. 从 [Releases](https://github.com/Emiyashare/md-reader/releases/latest) 下载 `MdReader-1.1.0.zip`。
2. 解压到你想放的文件夹。
3. 打开 `MdReader.exe`，把文件夹或文件拖进窗口。

想双击 `.md` 就用它打开：点右上角的 **Aa**，选「双击 .md 就用它打开…」。

需要 64 位的 Windows 10 或 11，以及 [WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)（Windows 11 自带）。程序没有代码签名，第一次打开时 Windows 可能会提示警告。

## 快捷键

| 按键 | 作用 |
|---|---|
| Ctrl+O / Ctrl+Shift+O | 打开文件 / 打开文件夹 |
| Ctrl+K | 搜文件名和内容 |
| Ctrl+F，然后 F3 / Shift+F3 | 在文中查找，下一处 / 上一处 |
| 在列表里按 ↑ / ↓ | 上一个 / 下一个文件 |
| Alt+← / Alt+→ | 后退 / 前进 |
| Ctrl+B | 显示或收起左边的列表 |
| Ctrl+= / Ctrl+− / Ctrl+0 | 字大一号 / 小一号 / 恢复默认 |
| Ctrl+W | 关闭窗口 |

## 数据存在哪

设置、打开过的文件夹，还有每份文件上次看时的副本（用来找出改动），都放在程序旁边的 `data` 文件夹里；那里写不进去时，放在 `%LOCALAPPDATA%\MdReader`。删掉这个文件夹就恢复成刚装好的样子。

除了文档里链接的网上图片，程序不从网上读取任何东西。

## 自己编译

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1
```

用的是 Windows 自带的 C# 编译器，不用另外装东西。第一次运行会从 nuget.org 下载 WebView2 SDK，并核对固定的校验值。成品在 `dist\MdReader`；加上 `-Zip` 会顺便打包。

| 文件夹 | 内容 |
|---|---|
| `src` | 窗口部分：读文件、搜索、跟随改动（C#） |
| `ui` | 窗口里的页面（HTML、CSS、JavaScript） |
| `ui/i18n.js` | 界面上的全部文字。要加一种语言，在这里加一段，再到 `ui/index.html` 加一个按钮 |

## 许可

[MIT](LICENSE)。用到的组件列在 [THIRD-PARTY.md](THIRD-PARTY.md)。
