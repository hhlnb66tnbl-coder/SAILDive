# SAILDive Windows 快速上手

[返回项目主页](../README.md) · [English overview](../README.en.md)

当前为 Windows 11 x64 源码预览版，不是已验证的安装包。以下是新人试用的步骤和排查方法；不要在办理支付、账户、提交、删除等实际任务时当作首次测试。

## 1. 准备环境，启动程序

安装 Git、Node.js 24 和 npm。PowerShell 中先查看版本：

```powershell
git --version
node --version
npm --version
git clone https://github.com/hhlnb66tnbl-coder/SAILDive.git
cd SAILDive
node scripts/check-lockfile.js
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
```

不要为安装临时关闭 Windows 安全防护。若下载失败，确认网络能访问所提示的官方依赖地址并重试对应步骤；不要使用不明安装包。语音引擎及本地视觉服务需要额外准备，参见 [中文 ASR 配置](saildive-asr.md)；需要上游运行时时按 README 的 `npm run servers` 操作。

### 从 Windows OpenSky 安装迁移配置

SAILDive 的 Windows 构建使用独立的 `SAILDive.exe`、应用 ID `app.saildive.desktop` 和 `%APPDATA%\SAILDive` 用户数据目录。退出原应用后，在同一个 Windows 用户账户内将原 `%APPDATA%\Opensky` 数据迁移到新的目录。先备份两个目录，遇到已有 SAILDive 配置时不要覆盖。可选语音模型和运行时位于安装资源目录，需单独迁移。源码仓库不包含用户配置或凭据。

## 2. 先验证文字指令，再启用语音

1. 在首次设置界面可以先选择稍后配置 AI。打开指令栏并输入 `label Hello`，应显示短暂的提示标签。
2. 准备一个空白测试窗口。逐条输入 `打开开始菜单`、`按下Win键` 等已包含在 Windows 回归测试中的命令；不要连发，观察每次实际结果。使用 Stop 停止当前会话。
3. 在设置中选择需要的 AI 连接方式（若使用云端，请确认它会接收哪些屏幕/文字数据以及收费方式），再测试简单、安全的任务。
4. 在语音设置中确认由本地引擎转写。按 [ASR 文档](saildive-asr.md) 安装 SenseVoice 或 X-ASR，或者使用已安装的 Whisper。用同一条简单命令比较文字输入与语音输入，例如“打开浏览器”。命令无误识别与目标正确定位是两项不同的验证。
5. 在测试页面加入与目标无关的动画，观察目标仍可识别时是否减少误暂停；再实际替换目标控件，确认不安全的操作被取消。不要通过关闭目标检查来测试。

### 自测记录

| 测试项 | 建议记录 | 预期 |
| --- | --- | --- |
| 文字命令 | 实际输入与结果 | 单条本地命令按预期执行 |
| 中文语音 | 后端、语言、识别出的文字 | 错词可被定位，不自动执行低置信度建议 |
| 动态页面 | 分辨率、缩放和变化位置 | 与目标无关的动态变化不应触发无谓中断，真实目标改变要停止 |
| 连续语音 | DeepSeek 路径、错误提示、下一条命令 | 支持的可恢复失败结束当前任务，重新进入监听；显式 Stop 不恢复 |
| 接管 | 测试环境中停止或替换目标 | 停止后不应出现新的自动输入 |
| 多屏 | 显示器与缩放配置 | 未经验证的坐标或窗口不得盲点 |

此表是待验证的验收目标，不是已测结果或准确率承诺。

## 3. 常见问题

| 现象 | 从这里排查 |
| --- | --- |
| 启动缺少 Electron | 确认前面的 npm 安装成功，运行仓库 README 中明确的 Electron 下载安装步骤。 |
| 中文识别很差 | 确认语言、麦克风输入与语音后端；按 ASR 文档核对是否缺少模型、tokens、Python 虚拟环境。不要将识别错误归咎于云端模型。 |
| 选择 SenseVoice 或 X-ASR 无法启动 | 核对对应目录结构；显式后端缺文件会报错。切回 `auto` 只会选择实际完整安装的后端。 |
| 指令停在目标变化 | 先看目标本身是否已变更，检查窗口焦点、显示缩放、多屏与应用状态。目标失效时重新明确发出指令，而不是要求自动重试旧点击。 |
| 语音任务失败后不再监听 | 记录使用的连接、最后提示及是否手动 Stop。连续监听修复有特定适用条件，不能保证所有错误都恢复。 |
| 无法获取画面或模型不支持图片 | 查设置中的服务商、模型能力与屏幕捕获权限。名称为 DeepSeek 并不代表每个模型支持视觉输入。 |

更多上游基础命令见 [commands.md](commands.md)，其中以 Opensky 命名的界面、版本或安装方式可能与本分支不完全一致。

## 4. 反馈和安全

在 [SAILDive Issues](https://github.com/hhlnb66tnbl-coder/SAILDive/issues) 反馈本分支问题，写清源码 commit、Windows 版本、显示缩放、模型/语音后端、最短复现步骤、预期和实际结果以及 Stop 是否有效。只用虚构数据。不要提交 API Key、真实录音、私密截图或包含凭据的日志。

疑似安全问题请遵循 [SECURITY.md](../SECURITY.md)；如本分支未开启私密报告功能，普通 Issue 只询问安全联系渠道，不披露漏洞细节。不要把该分支的特有问题直接当成上游 bug。
