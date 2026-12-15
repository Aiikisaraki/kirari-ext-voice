# kirari-ext-voice

Kirari 语音扩展包：中文 VITS 语音合成（AISHELL3，174 音色），完全离线。

## 验证安装

安装包只带运行时与音色目录清单，音色库需单独安装。下载后可离线合成。源码自测在扩展仓库运行，先安装依赖。

- `node --test` 验证空目录和安装行为。有本地 AISHELL3 模型时也会测试真实合成。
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
