# SAILDive 中文语音后端

Windows 上选择全本地 CPU 语音识别时，简体中文默认按 SenseVoice → X-ASR → Whisper 的顺序查找完整的已安装后端。其他语言默认 Whisper。

在 PowerShell 中，源码运行时的模型资源位于 `vendor/whisper/win-x64/`，安装版位于应用 `resources/whisper/` 内。SenseVoice 和 X-ASR 包含独立的 Python 环回 HTTP 服务，随父进程关闭退出。模型、虚拟环境和 Python 包不包含在 Git 仓库内。0.9.10 的公开 Windows x64 预览安装包包含可迁移的 X-ASR CPU 运行时；本地安装包还可包含已单独准备的 SenseVoice，优先使用各后端的 `python/python.exe`（按模型选择 CPython 3.12 或 3.14），兼容旧 `venv/Scripts/python.exe`。

## SenseVoiceSmall（CPU）

1. 从 [sherpa-onnx 模型仓库](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17) 下载 `model.int8.onnx` 和 `tokens.txt`，检查模型许可及校验值。
2. 在 `vendor/whisper/win-x64/sensevoice/` 中创建 `venv`，安装 `sherpa-onnx==2.0.4` 和 `numpy`。
3. 将 `app/sensevoice-server.py` 复制为该目录的 `server.py`，与两份模型文件放在一起。

```powershell
$dir = 'vendor/whisper/win-x64/sensevoice'
New-Item -ItemType Directory -Force $dir | Out-Null
py -3 -m venv "$dir/venv"
& "$dir/venv/Scripts/python.exe" -m pip install sherpa-onnx==2.0.4 numpy
Copy-Item app/sensevoice-server.py "$dir/server.py"
$env:OPENSKY_ASR_BACKEND = 'sensevoice'
npm start
```

模型文件参考修订 `2365baeacb507f821a0c8120fcee3d484dba7a07`，`model.int8.onnx` SHA256 `c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51`，`tokens.txt` SHA256 `f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc`。

## X-ASR（CPU）

使用 [X-ASR-zh-en](https://huggingface.co/GilgameshWind/X-ASR-zh-en) 的 480ms 模型，在 `vendor/whisper/win-x64/xasr/` 建立相同的虚拟环境并将 `app/xasr-server.py` 复制为 `server.py`。将 `encoder-480ms.onnx`、`decoder-480ms.onnx`、`joiner-480ms.onnx` 和 `tokens.txt` 放入其 `model/` 子目录。设置 `$env:OPENSKY_ASR_BACKEND = 'xasr'` 后启动应用。

## 参数

`OPENSKY_ASR_BACKEND` 可以取 `auto`、`sensevoice`、`xasr` 或 `whisper`。它优先于用户数据目录中的 `asr.json`（例如 `{"backend":"whisper"}`），显式选择缺少文件的后端会报错，自动模式才会回退。词典 `app/asr-terms.json` 可以按需编辑，自动替换仅用于简体中文及高置信度指令。

以上为源码预览版的手动配置流程，未在全新电脑上验证所有下载及依赖组合。
