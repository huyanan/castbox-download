# Castbox 下载工具 — 使用流程与产生文件说明

本文档说明完整使用过程、各阶段产生的文件，以及它们之间的依赖关系。

---

## 一、使用流程总览

```
┌─────────────────────────────────────────────────────────────────────────────┐
│  配置：CHANNEL_URL（环境变量或 index.js 默认）                                │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
         ┌────────────────────────────┼────────────────────────────┐
         ▼                            ▼                            ▼
┌─────────────────┐        ┌─────────────────────┐        ┌─────────────────┐
│ 方式 A          │        │ 方式 B               │        │ 方式 C           │
│ 只获取地址       │        │ 按 JSON 批量下载     │        │ 直接爬取并下载   │
│ GET_URLS_ONLY   │        │ DOWNLOAD_FROM_JSON   │        │ npm start       │
└────────┬────────┘        └──────────┬──────────┘        └────────┬────────┘
         │                            │                            │
         ▼                            ▼                            ▼
  产生 JSON + txt              读取 JSON                   只产生音频文件
  可再跑方式 B 下载            产生/更新音频                不产生 JSON
```

---

## 二、三种主要使用方式

### 方式 A：只获取音频地址列表（不下载）

**命令：**
```bash
GET_URLS_ONLY=true node index.js
```
指定其他频道（可选）：
```bash
CHANNEL_URL='https://castbox.fm/channel/你的频道名-idXXXX?country=us' GET_URLS_ONLY=true node index.js
```

**过程简述：**
1. 根据 `CHANNEL_URL` 解析出频道 ID、名称、目录名（如 `黑水公园_5721558`）。
2. 用 Puppeteer 打开该频道页，滚动/点击「加载更多」直到拿到所有节目链接。
3. 逐个打开节目页，从页面里抓取真实音频 URL（如 .m4a）。
4. 每处理一批就保存进度，支持中断后从上次进度继续。

**产生的文件：**

| 文件 | 路径/命名 | 说明 |
|------|-----------|------|
| **频道 URL 列表 JSON** | 项目根目录 / `audio_urls_<频道目录名>.json` | 例如 `audio_urls_黑水公园_5721558.json`。包含：`total`、`success`、`failed`、`timestamp`、`urls[]`（每项含 index、episodeUrl、audioUrl、filename、status 等）。 |
| **纯文本 URL 列表** | 项目根目录 / `audio_urls.txt` | 每行一条：`序号. 音频直链`，仅包含成功获取到 URL 的项。每次保存进度时会**覆盖**为该频道内容。 |

**说明：**  
- 不同频道会生成不同的 `audio_urls_<频道目录名>.json`，同一时间 `audio_urls.txt` 只对应**当前这次运行**的频道。

---

### 方式 B：根据已有 JSON 批量下载音频

**命令：**
```bash
DOWNLOAD_FROM_JSON=true node index.js
```
同样可通过 `CHANNEL_URL` 指定要下载的频道（必须与要使用的 JSON 对应）。

**过程简述：**
1. 根据当前 `CHANNEL_URL` 确定要读的 JSON：`audio_urls_<频道目录名>.json`。
2. 对 JSON 里每条记录：取 `audioUrl`、`filename`，查远程文件大小，看本地是否已有文件、大小是否一致。
3. 需要则下载到 `downloads/<频道目录名>/`，并更新该条记录的 `fileSize`、`downloaded`、`localFileSize`、`downloadStatus`、`downloadTime` 等。
4. 每处理若干条写回一次 JSON，便于中断续跑。

**读写的文件：**

| 类型 | 路径/命名 | 说明 |
|------|-----------|------|
| **输入/被更新** | 项目根目录 / `audio_urls_<频道目录名>.json` | 由方式 A 生成（或之前方式 B 更新过）。方式 B 会**原地更新**各条的下载状态、文件大小等。 |
| **输出目录** | `downloads/<频道目录名>/` | 例如 `downloads/黑水公园_5721558/`。里面是 `.m4a`（或其它格式）音频文件，文件名来自 JSON 的 `filename`。 |

**说明：**  
- 方式 B **不会**生成新的 `audio_urls.txt`，也不会改 `audio_urls.txt`（只有方式 A 的保存进度会写 txt）。
- 若希望「先拉列表、再断点续下」，推荐先跑方式 A，再跑方式 B。

---

### 方式 C：直接爬取并下载（一步到位，不生成 URL 列表）

**命令：**
```bash
node index.js
# 或
npm start
```

**过程简述：**
1. 同样根据 `CHANNEL_URL` 解析频道，用 Puppeteer 抓取该频道下所有节目链接。
2. 逐个打开节目页拿到音频 URL，**直接下载**到 `downloads/<频道目录名>/`，不调用“保存 URL 列表”的逻辑。

**产生的文件：**

| 类型 | 路径/命名 | 说明 |
|------|-----------|------|
| **仅音频文件** | `downloads/<频道目录名>/*.m4a` 等 | 只生成音频文件，**不会**生成或更新 `audio_urls_*.json`、`audio_urls.txt`。 |

**说明：**  
- 适合「只关心下到本地、不需要保留 URL 列表」的场景。  
- 断点续传、进度持久化依赖方式 A + 方式 B。

---

## 三、辅助脚本与产生的文件

### 1. `extract_audio_names.js` — 为 JSON 补全/更新音频名称

**命令：**
```bash
node extract_audio_names.js
```

**作用：**  
读取**当前脚本里写死的**两个 JSON 路径，对每个 `urls[]` 项根据 `audioUrl`、`episodeUrl`、`filename` 解析出可读的节目名，写入/更新字段 `audioName`。

**读写的文件：**

| 类型 | 路径（脚本内写死） | 说明 |
|------|--------------------|------|
| **输入/被更新** | `audio_urls.json` | 若存在则处理并**原地更新**。 |
| **输入/被更新** | `audio_urls_话茬儿杂谈-_-身边那些有趣的事_4156414.json` | 若存在则处理并**原地更新**。 |

**说明：**  
- 不产生新文件，只修改上述两个 JSON。  
- 若你使用其它频道或其它 JSON 文件名，需要改脚本里的路径数组。

---

### 2. `auto_download.sh` — 循环“按 JSON 下载”直到完成

**命令：**
```bash
./auto_download.sh
```

**过程：**  
多次执行 `DOWNLOAD_FROM_JSON=true node index.js`，每次结束后用 Node 读**当前目录下的 `audio_urls.json`**，统计 `downloaded === true` 的数量；若达到脚本里配置的 `TOTAL` 则退出，否则等待后重试。

**依赖与产生：**
- **依赖：** 当前目录下存在名为 **`audio_urls.json`** 的 JSON（且结构含 `urls[].downloaded`）。  
  注意：`index.js` 默认按频道生成的是 `audio_urls_<频道目录名>.json`，若你的文件名不是 `audio_urls.json`，需要把对应 JSON 复制/软链为 `audio_urls.json`，或修改脚本中的文件名与 `TOTAL`。
- **产生：** 仅通过 `index.js` 产生/更新：  
  - `downloads/<频道目录名>/` 下音频；  
  - 对应的 `audio_urls_<频道目录名>.json`（若 `CHANNEL_URL` 指向该频道）。  
  脚本还会写 **`castbox_download.log`**（当前目录，为本次运行的日志）。

---

### 3. `monitor_download.sh` — 监控“按 JSON 下载”的进度

**命令：**
```bash
./monitor_download.sh
```

**过程：**  
每隔几秒读一次**当前目录下的 `audio_urls.json`**，统计总数、已下载、已跳过、失败、待下载等，并检测是否在跑 `node index.js`。

**依赖：**  
同样依赖名为 **`audio_urls.json`** 的文件（与 `auto_download.sh` 一致）。

---

### 4. `monitor_progress.sh` — 监控“只获取地址”的进度

**命令：**
```bash
./monitor_progress.sh
```

**过程：**  
每隔几秒读一次 **`audio_urls.json`**，显示 total/success/failed 和最后更新时间。

**依赖：**  
同样依赖 **`audio_urls.json`**。

---

### 5. Web 界面（`index.html` + `server.js`）

**命令：**
```bash
npm run server
```
然后访问 http://localhost:3000

**过程：**  
前端通过 `fetch` 请求**写死在页面里的** JSON 路径，展示专辑列表与每个专辑的音频列表（标题、状态、大小、播放/下载链接等）。

**依赖的静态文件：**  
- 页面里当前写死为：  
  - `audio_urls.json`  
  - `audio_urls_话茬儿杂谈-_-身边那些有趣的事_4156414.json`  
  若你只有其它 `audio_urls_<频道名>.json`，需要改 `index.html` 里的专辑列表配置（或改成动态扫描/配置）。

**不产生新文件**，仅读取已有 JSON 和静态资源。

---

## 四、按文件汇总（谁产生 / 谁读取）

| 文件或目录 | 产生自 | 被谁读取/使用 |
|------------|--------|----------------|
| `audio_urls_<频道目录名>.json` | 方式 A（GET_URLS_ONLY）；方式 B 会更新同一文件 | 方式 B、Web 界面（若在 HTML 里配置了该文件名）、extract_audio_names.js（若在脚本里加了该路径） |
| `audio_urls.txt` | 方式 A 的保存进度（每次保存会覆盖） | 人工查看或其它脚本，项目逻辑未强制依赖 |
| `audio_urls.json` | 无（index.js 按频道只写 `audio_urls_<频道目录名>.json`） | auto_download.sh、monitor_download.sh、monitor_progress.sh、Web 界面、extract_audio_names.js。若要用这些脚本/页面，需自行复制或软链为 `audio_urls.json` |
| `downloads/<频道目录名>/*.m4a` 等 | 方式 B、方式 C | 本地播放、Web 界面中的“下载”链接（若指向该目录） |
| `castbox_download.log` | `auto_download.sh`（tee 到当前目录） | 人工排查问题 |

---

## 五、推荐使用顺序（断点续传 + 批量下载）

1. **配置频道**  
   设置环境变量 `CHANNEL_URL`（或使用 index.js 默认）。

2. **只拉列表**  
   `GET_URLS_ONLY=true node index.js`  
   → 得到 `audio_urls_<频道目录名>.json` 和 `audio_urls.txt`。

3. **（可选）补全名称**  
   若要用 Web 界面或需要 `audioName`，可把该 JSON 复制为 `audio_urls.json` 后运行 `node extract_audio_names.js`，再根据需要把结果拷回或保留为 `audio_urls.json`。

4. **按 JSON 下载**  
   `DOWNLOAD_FROM_JSON=true node index.js`  
   → 下载到 `downloads/<频道目录名>/`，并更新同一 JSON。

5. **（可选）自动重试到全部完成**  
   确保当前目录有 `audio_urls.json`（见上），改好 `auto_download.sh` 里的 `TOTAL`，运行 `./auto_download.sh`。

6. **（可选）在浏览器查看**  
   修改 `index.html` 中的专辑列表指向你的 JSON 文件，然后 `npm run server` 打开 Web 界面。

---

## 六、环境变量速查

| 变量 | 含义 | 示例 |
|------|------|------|
| `CHANNEL_URL` | 要爬取的 Castbox 频道页完整 URL | `https://castbox.fm/channel/黑水公园-id5721558?country=us` |
| `GET_URLS_ONLY` | 为 `true` 时只获取地址并写 JSON/txt，不下载 | `GET_URLS_ONLY=true node index.js` |
| `DOWNLOAD_FROM_JSON` | 为 `true` 时按当前频道的 JSON 批量下载并更新 JSON | `DOWNLOAD_FROM_JSON=true node index.js` |
| `START_INDEX` | 从第几条开始（0 起），仅影响方式 C 的下载顺序 | `START_INDEX=83 node index.js` |
| `USE_PROXY` | 为 `false` 时禁用代理 | `USE_PROXY=false node index.js` |
| `CLASH_PROXY` | 代理地址，默认 `http://127.0.0.1:7890` | `CLASH_PROXY=http://127.0.0.1:7890 node index.js` |

以上即为完整使用过程和其中产生的文件的总结。
