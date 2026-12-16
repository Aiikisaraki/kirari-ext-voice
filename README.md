# kirari-ext-voice

Kirari 双向语音扩展提供 `speech.tts` 和 `speech.stt`。默认使用本机 VITS 合成和 SenseVoice 识别，可分别切换到在线服务。保留原扩展 ID 和音色库目录。

## 配置双向语音

在桌宠版或 Core 的扩展设置中打开“双向语音”。识别和合成各自使用独立的模式、模型和密钥。选项保存后会通知运行中的扩展。

| 模式 | 语音识别 | 语音合成 |
| --- | --- | --- |
| local | 安装 SenseVoice 量化模型 | 安装 AISHELL3 等 VITS 音色库，可指定默认音色 |
| online | 填入完整的 /v1/audio/transcriptions URL 和模型名 | 填入完整的 /v1/audio/speech URL、模型名和在线音色 ID |
| off | 停止识别 | 无此模式 |

在线识别会将选中的语音转换为 16 kHz 单声道 WAV，以 multipart 的 file 和 model 字段发送，读取返回 JSON 的 text 字段。在线合成会将调用方提供的待朗读文本发给配置的服务，包括分句合成和协议回复。服务须接受 input、model、voice、response_format 并返回 WAV。此处的在线合成按完整音频或按句返回，不提供逐帧播放。仅允许 HTTPS 或本机回环 HTTP，不跟随重定向。可选密钥以 Bearer 方式发送，在宿主 settings.json 中以明文保存。请使用可信服务并限制设置文件的访问权限。两种模式之间不会自动回退。

## 安装本地识别模型

在实际运行的扩展目录执行 `node lib/install-stt.cjs`。源码目录也可以运行 `npm run install:stt`。安装器需要 curl 和 tar，下载约 163 MB 的 [SenseVoice int8 归档](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2)，核对 SHA-256 后写入 models/sensevoice。已有该归档时可执行 `node lib/install-stt.cjs 归档路径`。模型不随安装包分发，源代码目录下载的模型须另行复制到运行实例的同名目录。容器可挂载该目录。

转写只接受内联的 WAV、MP3、AMR-NB 或 SILK，单段最多 5 MiB、60 秒。SILK 由 silk-wasm 解码，其他格式经 FFmpeg 管道处理，不在磁盘保存录音。单个扩展进程同时处理一条识别请求。未安装识别模型时仍可合成，未安装音色库时也可识别。

## 验证安装

安装包只带运行时与音色目录清单，音色库需单独安装。下载后可离线合成。源码自测在扩展仓库运行，先安装依赖。

- `node --test` 验证空目录和安装行为。有本地 AISHELL3 模型时也会测试真实合成。两个本地模型均安装后还会回听 WAV 和 SILK。
- `node scripts/selftest.mjs --runtime-only` 只验证握手和音色枚举，不保证模型可用。
- 将 voices.catalog.json 中 AISHELL3 压缩包的内层文件解压至 voices/aishell3/，确保 model.onnx、tokens.txt、lexicon.txt 和 speakers.txt 位于同一层。运行 `node scripts/selftest.mjs` 生成 selftest.wav。

## 快速开始

| 环境 | 命令 |
| --- | --- |
| 桌宠端 / 核心版本机 | `npm run ext:install`（或 `node scripts/install.mjs`） |
| 核心版 Docker 容器 | `npm run ext:install:docker -- --docker pet-api` 或 `node scripts/install.mjs --docker pet-api` |

详细步骤、容器内脚本、常见问题 → [docs/INSTALL.md](docs/INSTALL.md)。

## 服务接口（speech.tts）

除 `listVoices` 与 `synthesize` 外，0.2.0 起支持：

- `streamChunk({streamId?, text, final?, voiceId?, speed?, format?})`：流式合成。文本片段按句切分，凑齐一句即返回一块可独立播放的音频 `{streamId, chunks:[{seq,text,dataUrl,format,durationMs,sampleRate?}], complete, durationMs, buffered}`；`final:true` 时 flush 剩余文本并结束该流。`cancelStream(streamId)` 可取消未完成流。
- 音色库管理已从宿主迁入插件：`listLibs`、`downloadLib`、`removeLib`、`progress`、`cancelDownload`。

0.2.0 起清单声明 `network` 权限用于下载音色库，升级后需要在宿主扩展授权里重新确认。

## 结构

    bin/server.cjs          sidecar 入口（JSON-RPC over stdio，宿主 host-node 模式拉起）
    lib/streaming.cjs       流式句子切分与状态机
    lib/voices.cjs          音色库目录/下载/删除/进度
    scripts/install.mjs     一键安装（本机 / 容器两种模式）
    scripts/ext-install.cjs 容器内管理脚本（镜像自带，宿主机不直接用）
    scripts/selftest.mjs    端到端自测（握手 → 列音色 → 合成）
    scripts/build-installer.mjs  NSIS 安装包（运行时，~6MB）
    voices.catalog.json     音色库清单（两端共享的单一事实源）
    voices/                 音色库存放处（安装后按需下载或手动放置）

## 文档

- docs/INSTALL.md — 安装指南（三环境）
- docs/voices-design.md — 音色库管理设计
- docs/mcp-apps-spec.md — MCP Apps 规范存档（路线 B 调研遗留，未采用）

### QQ 单聊语音

`speech.tts.synthesize({ text, format: "silk" })` 将本地合成采样重采样到 24 kHz 单声道，使用随扩展安装的 silk-wasm 编码，返回 `audio/silk` Data URL 和时长。默认合成和分段播放保留 WAV。升级时需重新安装扩展依赖并重启扩展。运行 `npm test` 验证编码器，安装音色后运行 `npm run selftest` 检查实际 WAV 合成和 SILK 编解码。

## 语音表达线索

扩展设置中的“语音表达线索”默认开启。关闭后新的识别请求只返回正文。开启时，合格录音附带 cues。按 20 毫秒分帧估计能量，排除首尾静音后统计至少 400 毫秒的内部低能量间隔。中文为主且有效跨度足够时提供每秒汉字数估计。环境噪声、音乐、多人说话及转写错误都可能影响结果。

本地 SenseVoice 仅在 Speech 事件且语音足够长时提供受限的 emotion 标签。在线识别只在本地计算时长、停顿和语速，忽略服务端情绪字段。标签描述录音，无法确认说话人或真实心情。合成侧支持通过 speed 调整节奏，在线服务须支持该参数。VITS 同样文本的时长存在随机波动。

安装两个本地模型且 Core 仓库位于同级目录后，可运行 `node scripts/check-core-voice.cjs 中文录音.wav`，验证录音读取、语音线索、三档语速及 SILK 回听。该脚本在本机打印测试录音的转写结果，请使用非敏感测试音频。
