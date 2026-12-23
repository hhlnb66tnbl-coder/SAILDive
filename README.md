# SAILDive

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**面向 Windows 11 的 AI 桌面自动化工具。** SAILDive 基于 [OpenSky v0.9.9](https://github.com/saadkamal/opensky/tree/v0.9.9) 的开源代码，围绕中文语音控制、识别定位、连续工作和交互体验进行了改进。本仓库为独立社区衍生项目，由 `hhlnb66tnbl-coder` 维护。

> 当前为源代码预览版（基于 0.9.9）。实际改进在 Windows 11 上开发和测试。其他操作系统、全新的 Windows 安装包和各云模型的兼容性仍待验证。

## 改进内容

| 方向 | SAILDive 的改进 |
| --- | --- |
| 目标定位 | DeepSeek 路径允许最长边 2560px 的高质量屏幕截图；细节截图、目标区域对比、Windows UI Automation 控件身份与窗口校验协作，降低缩放及动态页面带来的误判。 |
| 实际执行 | 改进点击区域与变化检测、等待和结果验证，减少无关动画导致的中断。在目标失效、用户接管或结果不确定时，取消当前不安全的操作。 |
| 连续语音 | 遇到可跳过的目标变更或无法验证结果时结束当前任务，并恢复聆听。显式停止和需要用户确认的操作继续遵循独立的控制逻辑。 |
| 中文 ASR | 支持本地 CPU SenseVoiceSmall int8 与可选 X-ASR-zh-en；中文自动选择已安装的后端，保留 Whisper 回退。加入基于拼音及上下文的电脑指令词纠错。 |
| DeepSeek | 保留上游 DeepSeek 接入与模型选择，关闭该路径的额外推理模式并优化工具调用、结果处理及屏幕输入。实际视觉能力取决于所选模型和服务。 |
| Windows 操作 | 支持 Win 键及常见 Windows 快捷操作；通用“打开浏览器”命令优先打开 Microsoft Edge。 |
| 视觉交互 | 天蓝色渐变界面、圆润 20px 指针、降低重复点按动画闪烁、恢复双层声音波形、设置页方向滑入和选项滑动动画。 |

详细变更见 [CHANGELOG.md](CHANGELOG.md)。

## 运行源码

需要 Windows 11 x64、Git、Node.js 24 与 npm。建议先在独立测试环境、记事本或无敏感数据的简单窗口中验证。

```powershell
git clone https://github.com/hhlnb66tnbl-coder/SAILDive.git
cd SAILDive
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
```

上述 Electron 安装脚本下载其运行时。需要上游 Whisper / 本地视觉模型运行时的功能，可按需执行 `npm run servers`（会下载或构建依赖）。Windows 安装包构建命令为 `npm run dist -- --win --x64 --publish never`，本预览版尚未验证干净环境安装包。

### 中文语音

[语音后端配置](docs/saildive-asr.md) 提供可选 SenseVoice 和 X-ASR CPU 模型的目录、依赖与切换方式。模型权重、Python 虚拟环境、用户录音均需在本地单独准备。

### AI 模型

在设置中的 **你的 AI** 选择服务商及该服务支持的模型。在软件内输入自己的 API Key。使用云模型时，屏幕截图和命令可能发送至所选服务商并产生费用，收费标准由服务商决定。本地 CPU 语音转写本身不需要付费 API。

## 测试

```powershell
node --test test/precision-upgrade.test.js test/target-check.test.js test/voice-continuation.test.js test/win-key.test.js test/saildive-ui.test.js
```

这些回归用例使用模拟数据和驱动。完整上游测试可通过 `npm test` 运行。由于桌面自动化存在识别误差，涉及账号、购买、发送、移动、删除等操作请使用测试数据并保留操作确认。按 Stop 可以停止当前任务。

## 致谢与许可证

SAILDive 的原始代码来自 [OpenSky](https://github.com/saadkamal/opensky)，感谢 Saad Kamal 和全部 OpenSky 贡献者。保留原始 Git 历史及 [MIT 许可证](LICENSE)。上游项目文档也保留在仓库中，原始简介见 [README.upstream.md](README.upstream.md)。可选模型、语音引擎和依赖分别遵循其自身许可证。

公开源码使用上游已授权的应用图标资源。本机定制图片、个人设置、API Key、日志及屏幕录制不随源码发布。

---

## English overview

SAILDive is an independent, Windows-focused fork of OpenSky v0.9.9. It improves Chinese CPU speech recognition, DeepSeek screenshot resolution and target checking, continuous listening after recoverable failures, Windows shortcuts, Edge launching, and a light sky-blue UI with animated settings. The current release is a source preview. See the changelog and speech setup guide for details. Original OpenSky contributors retain their copyright under the MIT license.
