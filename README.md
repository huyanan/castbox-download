# Castbox 音频下载爬虫

这是一个用于下载 Castbox 平台音频的 Node.js 爬虫工具。

## 功能

- 自动获取作者页面的所有音频列表
- 访问每个音频详情页面获取音频地址
- 批量下载音频文件到本地

## 安装

```bash
npm install
```

## 使用方法

```bash
npm start
```

或者：

```bash
node index.js
```

## 配置

在 `index.js` 中可以修改以下配置：

- `AUTHOR_PAGE_URL`: 作者页面地址
- `DOWNLOAD_DIR`: 下载目录（默认为 `downloads`）
- `AUDIO_SELECTOR`: 音频地址的选择器

## 注意事项

1. 请遵守网站的使用条款和 robots.txt
2. 下载速度已做限制，避免对服务器造成过大压力
3. 如果下载失败，程序会自动跳过并继续处理下一个
4. 已下载的文件不会重复下载

## 依赖

- puppeteer: 用于模拟浏览器访问页面
- axios: 用于下载音频文件
- fs-extra: 用于文件系统操作

