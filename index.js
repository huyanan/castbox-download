import puppeteer from 'puppeteer-core';
import axios from 'axios';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 配置
// 支持通过环境变量 CHANNEL_URL 指定专辑URL，否则使用默认URL
const CHANNEL_URL = process.env.CHANNEL_URL || 'https://castbox.fm/channel/%E9%BB%91%E6%B0%B4%E5%85%AC%E5%9B%AD-id5721558?country=us';
const AUTHOR_PAGE_URL = CHANNEL_URL;
const AUDIO_SELECTOR = '#root > div > div:nth-child(1) > audio > source';

// 从URL中提取专辑ID和名称，用于创建目录和文件名
function getChannelInfo(url) {
  try {
    // 提取ID（格式：-id4156414）
    const idMatch = url.match(/-id(\d+)/);
    const channelId = idMatch ? idMatch[1] : 'unknown';
    
    // 尝试从URL中提取名称（URL编码的中文）
    let channelName = 'channel';
    try {
      const decodedUrl = decodeURIComponent(url);
      const nameMatch = decodedUrl.match(/channel\/([^/]+?)-id/);
      if (nameMatch) {
        channelName = nameMatch[1].replace(/[<>:"/\\|?*]/g, '_').substring(0, 50);
      }
    } catch (e) {
      // 如果解码失败，使用ID作为名称
      channelName = `channel_${channelId}`;
    }
    
    return {
      id: channelId,
      name: channelName,
      dirName: `${channelName}_${channelId}`
    };
  } catch (e) {
    return {
      id: 'unknown',
      name: 'channel',
      dirName: 'channel_unknown'
    };
  }
}

const CHANNEL_INFO = getChannelInfo(CHANNEL_URL);
const DOWNLOAD_DIR = path.join(__dirname, 'downloads', CHANNEL_INFO.dirName);

// Clash 代理配置（默认端口 7890）
const CLASH_PROXY = process.env.CLASH_PROXY || 'http://127.0.0.1:7890';
const USE_PROXY = process.env.USE_PROXY !== 'false'; // 默认启用代理，可通过环境变量禁用

// 从指定索引开始下载（从0开始，设置为83表示从第84个开始，因为索引从0开始）
const START_INDEX = parseInt(process.env.START_INDEX || '0');

// 是否只获取音频地址列表（不下载）
const GET_URLS_ONLY = process.env.GET_URLS_ONLY === 'true';
// 是否根据 audio_urls.json 下载并更新文件大小信息
const DOWNLOAD_FROM_JSON = process.env.DOWNLOAD_FROM_JSON === 'true';
// 根据频道信息生成JSON文件名
const URLS_OUTPUT_FILE = path.join(__dirname, `audio_urls_${CHANNEL_INFO.dirName}.json`);

// 获取 Chrome 可执行文件路径
function getChromePath() {
  const chromePaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ];
  
  for (const chromePath of chromePaths) {
    if (fs.existsSync(chromePath)) {
      return chromePath;
    }
  }
  
  return null; // 使用默认的 Chromium
}

// Puppeteer 启动配置
function getPuppeteerLaunchOptions() {
  const chromePath = getChromePath();
  
  if (!chromePath) {
    throw new Error('未找到 Chrome 浏览器，请安装 Google Chrome 或 Chromium');
  }
  
  const args = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-accelerated-2d-canvas',
    '--disable-gpu',
    '--disable-software-rasterizer'
  ];
  
  // 如果启用代理，添加代理参数
  if (USE_PROXY && CLASH_PROXY) {
    args.push(`--proxy-server=${CLASH_PROXY}`);
    console.log(`使用代理: ${CLASH_PROXY}`);
  }
  
  const options = {
    executablePath: chromePath,
    headless: true,
    args: args,
    ignoreDefaultArgs: ['--disable-extensions'],
    timeout: 60000 // 增加超时时间
  };
  
  return options;
}

// 确保下载目录存在
await fs.ensureDir(DOWNLOAD_DIR);

/**
 * 获取所有音频列表页面的链接
 */
async function getAudioLinks() {
  console.log('正在启动浏览器...');
  const browser = await puppeteer.launch(getPuppeteerLaunchOptions());
  
  let page = null;
  try {
    page = await browser.newPage();
    
    // 设置 User-Agent
    await page.setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    
    // 忽略页面错误
    page.on('error', (err) => {
      if (!err.message.includes('Target closed') && !err.message.includes('Protocol error')) {
        console.warn(`页面错误: ${err.message}`);
      }
    });
    
    await page.setViewport({ width: 1920, height: 1080 });
    
    console.log('正在访问作者页:', AUTHOR_PAGE_URL);
    try {
      await page.goto(AUTHOR_PAGE_URL, { 
        waitUntil: 'domcontentloaded',
        timeout: 120000 
      });
    } catch (error) {
      if (error.message.includes('ERR_CONNECTION_TIMED_OUT') || error.message.includes('Navigation timeout')) {
        console.warn('页面加载超时，尝试继续...');
        // 等待一段时间后继续
        await new Promise(resolve => setTimeout(resolve, 5000));
      } else {
        throw error;
      }
    }
    
    // 等待页面加载完成
    await new Promise(resolve => setTimeout(resolve, 3000));
    
    console.log('开始滚动爬取所有音频链接...');
    
    // 滚动爬取所有链接
    let previousLinkCount = 0;
    let currentLinkCount = 0;
    let stableCount = 0;
    let scrollAttempts = 0;
    const maxScrollAttempts = 50; // 最多尝试50次
    const stableThreshold = 5; // 连续5次链接数不变则认为加载完成
    
    while (scrollAttempts < maxScrollAttempts) {
      scrollAttempts++;
      
      // 获取当前链接数量
      try {
        currentLinkCount = await page.evaluate(() => {
          return document.querySelectorAll('a[href*="/episode/"]').length;
        });
      } catch (e) {
        console.warn(`获取链接数量时出错: ${e.message}`);
        break;
      }
      
      console.log(`[滚动 ${scrollAttempts}] 当前链接数: ${currentLinkCount}`);
      
      // 如果链接数量增加，重置稳定计数
      if (currentLinkCount > previousLinkCount) {
        stableCount = 0;
        console.log(`  ✓ 发现新链接，继续滚动...`);
      } else {
        stableCount++;
        if (stableCount >= stableThreshold) {
          console.log(`  ✓ 链接数量已稳定（连续 ${stableThreshold} 次无变化），停止滚动`);
          break;
        }
      }
      
      previousLinkCount = currentLinkCount;
      
      // 滚动到底部
      try {
        await page.evaluate(() => {
          const scrollHeight = document.body.scrollHeight || document.documentElement.scrollHeight;
          window.scrollTo({
            top: scrollHeight,
            behavior: 'smooth'
          });
        });
      } catch (e) {
        console.warn(`滚动时出错: ${e.message}`);
      }
      
      // 等待内容加载
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      // 尝试点击"加载更多"按钮（如果存在）
      try {
        const loadMoreButton = await page.evaluate(() => {
          // 查找包含"加载更多"或"Load More"文本的按钮
          const buttons = Array.from(document.querySelectorAll('button, [role="button"], a[class*="button"]'));
          for (const btn of buttons) {
            const text = btn.textContent || btn.innerText || '';
            const ariaLabel = btn.getAttribute('aria-label') || '';
            if (text.includes('加载更多') || text.includes('Load More') || 
                text.includes('加载') || ariaLabel.includes('load more') ||
                btn.className.includes('loadMore') || btn.className.includes('load-more')) {
              const rect = btn.getBoundingClientRect();
              if (rect.top >= 0 && rect.left >= 0 && 
                  rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
                  rect.right <= (window.innerWidth || document.documentElement.clientWidth)) {
                return true;
              }
            }
          }
          return false;
        });
        
        if (loadMoreButton) {
          await page.evaluate(() => {
            const buttons = Array.from(document.querySelectorAll('button, [role="button"], a[class*="button"]'));
            for (const btn of buttons) {
              const text = btn.textContent || btn.innerText || '';
              const ariaLabel = btn.getAttribute('aria-label') || '';
              if (text.includes('加载更多') || text.includes('Load More') || 
                  text.includes('加载') || ariaLabel.includes('load more') ||
                  btn.className.includes('loadMore') || btn.className.includes('load-more')) {
                const rect = btn.getBoundingClientRect();
                if (rect.top >= 0 && rect.left >= 0 && 
                    rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
                    rect.right <= (window.innerWidth || document.documentElement.clientWidth)) {
                  btn.click();
                  return;
                }
              }
            }
          });
          console.log(`  找到"加载更多"按钮，已点击...`);
          await new Promise(resolve => setTimeout(resolve, 3000));
        }
      } catch (e) {
        // 忽略错误，可能没有这个按钮
      }
      
      // 再次检查链接数量（点击按钮后可能增加）
      try {
        const newCount = await page.evaluate(() => {
          return document.querySelectorAll('a[href*="/episode/"]').length;
        });
        if (newCount > currentLinkCount) {
          currentLinkCount = newCount;
          stableCount = 0;
          console.log(`  ✓ 点击按钮后链接数增加到: ${newCount}`);
        }
      } catch (e) {
        // 忽略错误
      }
    }
    
    if (scrollAttempts >= maxScrollAttempts) {
      console.log(`⚠ 达到最大滚动次数 (${maxScrollAttempts})，停止滚动`);
    }
    
    console.log(`滚动完成，最终链接数: ${currentLinkCount}\n`);
    console.log('正在查找音频列表...');
    // 查找 trackListCon_list 下的所有音频链接
    const audioLinks = await page.evaluate(() => {
      const links = [];
      // 查找包含 trackListCon_list 的元素
      const listContainer = document.querySelector('[class*="trackListCon"]') || 
                           document.querySelector('[class*="trackList"]') ||
                           document.querySelector('ul') ||
                           document.querySelector('[role="list"]');
      
      if (listContainer) {
        // 查找所有链接
        const allLinks = listContainer.querySelectorAll('a[href*="/episode/"]');
        allLinks.forEach(link => {
          const href = link.getAttribute('href');
          if (href && href.includes('/episode/')) {
            const fullUrl = href.startsWith('http') ? href : `https://castbox.fm${href}`;
            if (!links.includes(fullUrl)) {
              links.push(fullUrl);
            }
          }
        });
      }
      
      // 如果上面的方法没找到，尝试更通用的方法
      if (links.length === 0) {
        const allEpisodeLinks = document.querySelectorAll('a[href*="/episode/"]');
        allEpisodeLinks.forEach(link => {
          const href = link.getAttribute('href');
          if (href) {
            const fullUrl = href.startsWith('http') ? href : `https://castbox.fm${href}`;
            if (!links.includes(fullUrl)) {
              links.push(fullUrl);
            }
          }
        });
      }
      
      return links;
    });
    
    console.log(`找到 ${audioLinks.length} 个音频链接`);
    return audioLinks;
    
  } catch (error) {
    // 忽略连接错误
    if (error.message && (
      error.message.includes('Target closed') ||
      error.message.includes('Protocol error') ||
      error.message.includes('socket hang up') ||
      error.message.includes('ECONNRESET')
    )) {
      console.warn('连接错误（可忽略）:', error.message);
      return [];
    }
    throw error;
  } finally {
    if (page && !page.isClosed()) {
      try {
        await page.close();
      } catch (e) {
        // 忽略关闭错误
      }
    }
    try {
      await browser.close();
    } catch (e) {
      // 忽略关闭错误
    }
  }
}

/**
 * 自动滚动页面以加载更多内容
 */
async function autoScroll(page) {
  console.log('开始滚动页面以加载更多内容...');
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      let lastHeight = 0;
      let sameHeightCount = 0;
      const maxSameHeightCount = 5; // 连续5次高度不变则认为加载完成
      const distance = 300;
      
      const timer = setInterval(() => {
        const scrollHeight = document.body.scrollHeight || document.documentElement.scrollHeight;
        const currentScroll = window.pageYOffset || document.documentElement.scrollTop;
        
        // 滚动到底部
        window.scrollTo(0, scrollHeight);
        
        // 检查高度是否变化
        if (scrollHeight === lastHeight) {
          sameHeightCount++;
          if (sameHeightCount >= maxSameHeightCount) {
            clearInterval(timer);
            // 再等待一下，确保动态内容加载完成
            setTimeout(() => {
              resolve();
            }, 2000);
          }
        } else {
          sameHeightCount = 0;
          lastHeight = scrollHeight;
        }
      }, 500);
    });
  });
  console.log('滚动完成，等待内容加载...');
  // 额外等待，确保动态内容加载完成
  await new Promise(resolve => setTimeout(resolve, 3000));
}

/**
 * 从音频详情页面获取音频地址
 */
async function getAudioUrl(episodeUrl, browser = null) {
  console.log(`正在获取音频地址: ${episodeUrl}`);
  
  let shouldCloseBrowser = false;
  if (!browser) {
    browser = await puppeteer.launch(getPuppeteerLaunchOptions());
    shouldCloseBrowser = true;
  }
  
  let page = null;
  try {
    page = await browser.newPage();
    
    // 设置 User-Agent
    await page.setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    
    // 忽略 WebSocket 错误（浏览器关闭时的正常现象）
    page.on('error', (err) => {
      if (!err.message.includes('Target closed') && !err.message.includes('Protocol error')) {
        console.warn(`页面错误: ${err.message}`);
      }
    });
    
    await page.setViewport({ width: 1920, height: 1080 });
    
    try {
      await page.goto(episodeUrl, { 
        waitUntil: 'domcontentloaded',
        timeout: 120000 
      });
    } catch (error) {
      if (error.message.includes('ERR_CONNECTION_TIMED_OUT') || error.message.includes('Navigation timeout')) {
        console.warn('页面加载超时，尝试继续...');
        await new Promise(resolve => setTimeout(resolve, 5000));
      } else {
        throw error;
      }
    }
    
    // 等待音频元素加载
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    // 尝试多种方式获取音频地址
    const audioUrl = await page.evaluate((selector) => {
      // 方法1: 使用指定的 selector
      let source = document.querySelector(selector);
      if (source && source.src) {
        return source.src;
      }
      
      // 方法2: 查找 audio 标签下的 source
      const audio = document.querySelector('audio source');
      if (audio && audio.src) {
        return audio.src;
      }
      
      // 方法3: 查找 audio 标签的 src 属性
      const audioElement = document.querySelector('audio');
      if (audioElement && audioElement.src) {
        return audioElement.src;
      }
      
      // 方法4: 查找所有可能的音频链接
      const allSources = document.querySelectorAll('source');
      for (let s of allSources) {
        if (s.src && (s.src.includes('.m4a') || s.src.includes('.mp3') || s.src.includes('.mp4'))) {
          return s.src;
        }
      }
      
      return null;
    }, AUDIO_SELECTOR);
    
    // 关闭页面
    if (page) {
      await page.close().catch(() => {});
    }
    
    return audioUrl;
    
  } catch (error) {
    // 忽略常见的连接错误
    if (error.message.includes('Target closed') || 
        error.message.includes('Protocol error') ||
        error.message.includes('socket hang up') ||
        error.message.includes('ECONNRESET')) {
      console.warn(`连接中断，跳过: ${episodeUrl}`);
      return null;
    }
    
    console.error(`获取音频地址失败 (${episodeUrl}):`, error.message);
    return null;
  } finally {
    // 只关闭页面，不关闭浏览器（如果浏览器是共享的）
    if (page && !page.isClosed()) {
      try {
        await page.close();
      } catch (e) {
        // 忽略关闭错误
      }
    }
    
    // 如果是临时创建的浏览器，则关闭它
    if (shouldCloseBrowser && browser) {
      try {
        await browser.close();
      } catch (e) {
        // 忽略关闭错误
      }
    }
  }
}

/**
 * 格式化文件大小
 */
function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
}

/**
 * 获取远程文件大小（通过 HEAD 请求）
 */
async function getRemoteFileSize(audioUrl) {
  try {
    const axiosConfig = {
      method: 'HEAD',
      url: audioUrl,
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    };
    
    if (USE_PROXY && CLASH_PROXY) {
      axiosConfig.proxy = {
        host: CLASH_PROXY.replace(/^https?:\/\//, '').split(':')[0],
        port: parseInt(CLASH_PROXY.split(':').pop() || '7890'),
        protocol: CLASH_PROXY.startsWith('https') ? 'https' : 'http'
      };
    }
    
    const response = await axios(axiosConfig);
    const contentLength = response.headers['content-length'];
    return contentLength ? parseInt(contentLength) : null;
  } catch (error) {
    console.warn(`  获取远程文件大小失败: ${error.message}`);
    return null;
  }
}

/**
 * 下载音频文件
 */
async function downloadAudio(audioUrl, filename, maxRetries = 3) {
  let lastRetry = 0;
  
  while (lastRetry < maxRetries) {
    try {
      console.log(`  [下载] 开始下载: ${filename}`);
      console.log(`  [下载] URL: ${audioUrl}`);
      
      const axiosConfig = {
        method: 'GET',
        url: audioUrl,
        responseType: 'stream',
        timeout: 300000, // 5分钟超时
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      };
      
      // 如果启用代理，添加代理配置
      if (USE_PROXY && CLASH_PROXY) {
        axiosConfig.proxy = {
          host: CLASH_PROXY.replace(/^https?:\/\//, '').split(':')[0],
          port: parseInt(CLASH_PROXY.split(':').pop() || '7890'),
          protocol: CLASH_PROXY.startsWith('https') ? 'https' : 'http'
        };
        console.log(`  [下载] 使用代理: ${CLASH_PROXY}`);
      }
      
      const response = await axios(axiosConfig);
      
      // 获取文件总大小
      const contentLength = response.headers['content-length'];
      const totalSize = contentLength ? parseInt(contentLength) : null;
      
      if (totalSize) {
        console.log(`  [下载] 文件大小: ${formatBytes(totalSize)}`);
      } else {
        console.log(`  [下载] 文件大小: 未知`);
      }
      
      const filePath = path.join(DOWNLOAD_DIR, filename);
      const writer = fs.createWriteStream(filePath);
      
      let downloadedBytes = 0;
      let lastProgressTime = Date.now();
      let lastProgressBytes = 0;
      const progressInterval = 2000; // 每2秒输出一次进度
      
      // 监听数据流
      response.data.on('data', (chunk) => {
        downloadedBytes += chunk.length;
        const now = Date.now();
        
        // 每2秒或每10MB输出一次进度
        if (now - lastProgressTime >= progressInterval || downloadedBytes - lastProgressBytes >= 10 * 1024 * 1024) {
          const elapsed = (now - lastProgressTime) / 1000; // 秒
          const speed = (downloadedBytes - lastProgressBytes) / elapsed; // 字节/秒
          
          if (totalSize) {
            const percent = ((downloadedBytes / totalSize) * 100).toFixed(2);
            console.log(`  [下载进度] ${formatBytes(downloadedBytes)} / ${formatBytes(totalSize)} (${percent}%) | 速度: ${formatBytes(speed)}/s`);
          } else {
            console.log(`  [下载进度] ${formatBytes(downloadedBytes)} | 速度: ${formatBytes(speed)}/s`);
          }
          
          lastProgressTime = now;
          lastProgressBytes = downloadedBytes;
        }
      });
      
      // 监听响应流错误
      response.data.on('error', (error) => {
        console.error(`  [下载错误] 响应流错误: ${error.message}`);
        writer.destroy();
        throw error;
      });
      
      // 监听写入流错误
      writer.on('error', (error) => {
        console.error(`  [下载错误] 写入流错误: ${error.message}`);
        response.data.destroy();
        throw error;
      });
      
      // 管道数据
      response.data.pipe(writer);
      
      return new Promise((resolve, reject) => {
        // 设置超时检测（每30秒检查一次）
        const timeoutInterval = setInterval(() => {
          const now = Date.now();
          const timeSinceLastUpdate = now - lastProgressTime;
          
          if (downloadedBytes > 0 && downloadedBytes < (totalSize || Infinity)) {
            if (timeSinceLastUpdate > 30000) { // 30秒没有更新
              console.error(`  [下载超时] 30秒内没有数据更新，已下载: ${formatBytes(downloadedBytes)}`);
              clearInterval(timeoutInterval);
              writer.destroy();
              response.data.destroy();
              reject(new Error('下载超时：30秒内没有数据更新'));
            } else {
              console.log(`  [下载状态] 已下载: ${formatBytes(downloadedBytes)}, 距离上次更新: ${Math.round(timeSinceLastUpdate / 1000)}秒`);
            }
          }
        }, 10000); // 每10秒检查一次
        
        writer.on('finish', () => {
          clearInterval(timeoutInterval);
          const finalSize = fs.statSync(filePath).size;
          console.log(`  [下载完成] ${filename}`);
          console.log(`  [下载完成] 最终大小: ${formatBytes(finalSize)}`);
          if (totalSize && finalSize !== totalSize) {
            console.warn(`  [警告] 文件大小不匹配: 期望 ${formatBytes(totalSize)}, 实际 ${formatBytes(finalSize)}`);
          }
          resolve(filePath);
        });
        
        writer.on('error', (error) => {
          clearInterval(timeoutInterval);
          console.error(`  [下载错误] 写入错误: ${error.message}`);
          reject(error);
        });
        
        response.data.on('end', () => {
          console.log(`  [下载] 数据流结束，已下载: ${formatBytes(downloadedBytes)}`);
        });
      });
      
    } catch (error) {
      lastRetry++;
      console.error(`  [下载失败] (${filename}) 第 ${lastRetry}/${maxRetries} 次尝试: ${error.message}`);
      
      if (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT' || error.message.includes('timeout')) {
        if (lastRetry < maxRetries) {
          const waitTime = lastRetry * 2; // 递增等待时间
          console.log(`  [重试] ${waitTime}秒后重试...`);
          await new Promise(resolve => setTimeout(resolve, waitTime * 1000));
          continue;
        }
      }
      
      if (lastRetry >= maxRetries) {
        console.error(`  [下载失败] 已达到最大重试次数: ${filename}`);
        throw error;
      }
    }
  }
}

/**
 * 生成安全的文件名
 */
function sanitizeFilename(filename) {
  return filename
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, '_')
    .substring(0, 200); // 限制文件名长度
}

/**
 * 获取所有音频下载地址列表（带重试和错误恢复）
 */
async function getAllAudioUrls() {
  let sharedBrowser = null;
  const audioUrlList = [];
  let retryCount = 0;
  const maxRetries = 3;
  
  console.log(`\n频道信息:`);
  console.log(`  名称: ${CHANNEL_INFO.name}`);
  console.log(`  ID: ${CHANNEL_INFO.id}`);
  console.log(`  目录: ${CHANNEL_INFO.dirName}`);
  console.log(`  JSON文件: ${URLS_OUTPUT_FILE}\n`);
  
  while (retryCount < maxRetries) {
    try {
      console.log(`\n开始获取所有音频下载地址... (尝试 ${retryCount + 1}/${maxRetries})\n`);
      
      // 如果浏览器已存在，先关闭
      if (sharedBrowser && sharedBrowser.isConnected()) {
        try {
          await sharedBrowser.close();
        } catch (e) {
          // 忽略关闭错误
        }
      }
      
      // 创建共享的浏览器实例以提高效率
      sharedBrowser = await puppeteer.launch(getPuppeteerLaunchOptions());
      
      // 忽略浏览器级别的错误
      sharedBrowser.on('disconnected', () => {
        console.warn('浏览器连接断开，将重新创建...');
      });
      
      // 1. 获取所有音频链接
      const audioLinks = await getAudioLinks();
      
      if (audioLinks.length === 0) {
        console.log('未找到任何音频链接，请检查页面结构或网络连接');
        retryCount++;
        if (retryCount < maxRetries) {
          console.log(`等待 5 秒后重试...`);
          await new Promise(resolve => setTimeout(resolve, 5000));
          continue;
        }
        return [];
      }
      
      console.log(`\n找到 ${audioLinks.length} 个音频链接，开始获取下载地址...\n`);
      
      // 检查是否有已保存的进度
      let savedProgress = null;
      try {
        if (await fs.pathExists(URLS_OUTPUT_FILE)) {
          savedProgress = await fs.readJson(URLS_OUTPUT_FILE);
          console.log(`发现已保存的进度: ${savedProgress.success || 0} 个成功，${savedProgress.failed || 0} 个失败`);
        }
      } catch (e) {
        // 忽略读取错误
      }
      
      // 2. 遍历每个链接，获取音频地址
      let startIndex = 0;
      if (savedProgress && savedProgress.urls) {
        // 从上次失败的地方继续
        const successCount = savedProgress.urls.filter(u => u.status === 'success').length;
        startIndex = successCount;
        console.log(`从索引 ${startIndex} 继续（已成功获取 ${successCount} 个）\n`);
        // 复制已成功的记录
        audioUrlList.push(...savedProgress.urls.filter(u => u.status === 'success'));
      }
      
      for (let i = startIndex; i < audioLinks.length; i++) {
        const link = audioLinks[i];
        console.log(`[${i + 1}/${audioLinks.length}] 处理: ${link}`);
        
        let attemptCount = 0;
        const maxAttempts = 3;
        let success = false;
        
        while (attemptCount < maxAttempts && !success) {
          attemptCount++;
          try {
            // 如果浏览器已关闭，重新创建
            if (!sharedBrowser || !sharedBrowser.isConnected()) {
              console.log('  重新创建浏览器实例...');
              try {
                if (sharedBrowser) await sharedBrowser.close();
              } catch (e) {}
              sharedBrowser = await puppeteer.launch(getPuppeteerLaunchOptions());
            }
            
            // 获取音频地址（使用共享的浏览器实例）
            const audioUrl = await getAudioUrl(link, sharedBrowser);
            
            if (!audioUrl) {
              if (attemptCount < maxAttempts) {
                console.log(`  ✗ 未找到音频地址，第 ${attemptCount} 次尝试，等待后重试...`);
                await new Promise(resolve => setTimeout(resolve, 2000));
                continue;
              }
              console.log(`  ✗ 未找到音频地址，已尝试 ${maxAttempts} 次，跳过`);
              audioUrlList.push({
                index: i + 1,
                episodeUrl: link,
                audioUrl: null,
                status: 'failed'
              });
              success = true; // 标记为已处理，继续下一个
              continue;
            }
            
            console.log(`  ✓ 找到音频地址: ${audioUrl}`);
            
            // 生成文件名
            const urlParts = audioUrl.split('/');
            const originalFilename = urlParts[urlParts.length - 1] || `audio_${i + 1}.m4a`;
            const safeFilename = sanitizeFilename(decodeURIComponent(originalFilename));
            
            audioUrlList.push({
              index: i + 1,
              episodeUrl: link,
              audioUrl: audioUrl,
              filename: safeFilename,
              status: 'success'
            });
            
            success = true;
            
            // 每10个保存一次进度
            if ((i + 1) % 10 === 0) {
              await saveProgress(audioLinks.length, audioUrlList);
            }
            
            // 添加延迟，避免请求过快
            await new Promise(resolve => setTimeout(resolve, 1000));
            
          } catch (error) {
            console.error(`  ✗ 处理失败 (尝试 ${attemptCount}/${maxAttempts}): ${error.message}`);
            
            if (attemptCount < maxAttempts) {
              const waitTime = attemptCount * 2;
              console.log(`  等待 ${waitTime} 秒后重试...`);
              await new Promise(resolve => setTimeout(resolve, waitTime * 1000));
              
              // 重新创建浏览器
              try {
                if (sharedBrowser) await sharedBrowser.close();
              } catch (e) {}
              sharedBrowser = await puppeteer.launch(getPuppeteerLaunchOptions());
            } else {
              console.error(`  ✗ 已尝试 ${maxAttempts} 次，跳过此链接`);
              audioUrlList.push({
                index: i + 1,
                episodeUrl: link,
                audioUrl: null,
                status: 'error',
                error: error.message
              });
              success = true; // 标记为已处理，继续下一个
            }
          }
        }
      }
    
      // 保存到文件
      await saveProgress(audioLinks.length, audioUrlList);
      
      const successCount = audioUrlList.filter(item => item.status === 'success').length;
      const failedCount = audioUrlList.filter(item => item.status === 'failed' || item.status === 'error').length;
      
      console.log(`\n✓ 音频地址列表已保存到: ${URLS_OUTPUT_FILE}`);
      console.log(`  总计: ${audioLinks.length} 个`);
      console.log(`  成功: ${successCount} 个`);
      console.log(`  失败: ${failedCount} 个`);
      
      // 如果全部成功，退出重试循环
      if (successCount === audioLinks.length) {
        console.log(`\n🎉 成功获取所有 ${successCount} 个音频地址！`);
        break;
      } else if (successCount > 0) {
        console.log(`\n⚠ 部分成功，已获取 ${successCount}/${audioLinks.length} 个音频地址`);
        // 如果成功数足够多，也退出
        if (successCount / audioLinks.length >= 0.9) {
          console.log(`成功率 ${(successCount / audioLinks.length * 100).toFixed(1)}%，退出重试`);
          break;
        }
      }
      
      retryCount++;
      if (retryCount < maxRetries) {
        console.log(`\n等待 10 秒后重试...`);
        await new Promise(resolve => setTimeout(resolve, 10000));
      }
      
    } catch (error) {
      console.error(`\n发生错误 (尝试 ${retryCount + 1}/${maxRetries}):`, error.message);
      
      // 保存当前进度
      if (audioUrlList.length > 0) {
        await saveProgress(0, audioUrlList);
      }
      
      retryCount++;
      if (retryCount < maxRetries) {
        console.log(`等待 10 秒后重试...`);
        await new Promise(resolve => setTimeout(resolve, 10000));
      } else {
        console.error('已达到最大重试次数，退出');
        throw error;
      }
    } finally {
      // 关闭浏览器
      if (sharedBrowser) {
        try {
          await sharedBrowser.close();
        } catch (e) {
          // 忽略关闭错误
        }
      }
    }
  }
  
  return audioUrlList;
}

/**
 * 保存进度到文件
 */
async function saveProgress(total, audioUrlList) {
  const outputData = {
    total: total || audioUrlList.length,
    success: audioUrlList.filter(item => item.status === 'success').length,
    failed: audioUrlList.filter(item => item.status === 'failed' || item.status === 'error').length,
    timestamp: new Date().toISOString(),
    urls: audioUrlList
  };
  
  await fs.writeJson(URLS_OUTPUT_FILE, outputData, { spaces: 2 });
  
  // 同时保存为纯文本格式（每行一个URL）
  const textFile = path.join(__dirname, 'audio_urls.txt');
  const textContent = audioUrlList
    .filter(item => item.audioUrl)
    .map(item => `${item.index}. ${item.audioUrl}`)
    .join('\n');
  await fs.writeFile(textFile, textContent, 'utf-8');
}

/**
 * 根据 audio_urls.json 下载所有音频并更新文件大小信息
 */
async function downloadFromJson() {
  try {
    console.log('开始根据 JSON 文件下载音频文件...\n');
    console.log(`频道信息:`);
    console.log(`  名称: ${CHANNEL_INFO.name}`);
    console.log(`  ID: ${CHANNEL_INFO.id}`);
    console.log(`  目录: ${CHANNEL_INFO.dirName}`);
    console.log(`  JSON文件: ${URLS_OUTPUT_FILE}\n`);
    
    // 读取 JSON 文件
    if (!await fs.pathExists(URLS_OUTPUT_FILE)) {
      console.error(`错误: 找不到文件 ${URLS_OUTPUT_FILE}`);
      console.error('请先运行 GET_URLS_ONLY=true node index.js 获取音频地址列表');
      return;
    }
    
    const data = await fs.readJson(URLS_OUTPUT_FILE);
    const audioList = data.urls || [];
    
    if (audioList.length === 0) {
      console.log('音频列表为空');
      return;
    }
    
    console.log(`找到 ${audioList.length} 个音频，开始处理...\n`);
    
    let updatedCount = 0;
    let downloadedCount = 0;
    let skippedCount = 0;
    let errorCount = 0;
    
    for (let i = 0; i < audioList.length; i++) {
      const item = audioList[i];
      const { index, audioUrl, filename } = item;
      
      if (!audioUrl) {
        console.log(`[${index}/${audioList.length}] 跳过: 无音频地址`);
        skippedCount++;
        continue;
      }
      
      console.log(`\n[${index}/${audioList.length}] 处理: ${filename || `音频 ${index}`}`);
      console.log(`  URL: ${audioUrl}`);
      
      try {
        // 获取远程文件大小
        const remoteSize = await getRemoteFileSize(audioUrl);
        if (remoteSize) {
          console.log(`  远程文件大小: ${formatBytes(remoteSize)}`);
          item.fileSize = remoteSize;
        } else {
          console.log(`  警告: 无法获取远程文件大小`);
        }
        
        // 检查本地文件
        const localFilePath = path.join(DOWNLOAD_DIR, filename || `audio_${index}.m4a`);
        const localFileExists = await fs.pathExists(localFilePath);
        let localSize = null;
        
        if (localFileExists) {
          const stats = await fs.stat(localFilePath);
          localSize = stats.size;
          console.log(`  本地文件大小: ${formatBytes(localSize)}`);
          
          // 比较文件大小
          if (remoteSize && localSize === remoteSize) {
            console.log(`  ✓ 文件已存在且大小一致，跳过下载`);
            item.downloaded = true;
            item.localFileSize = localSize;
            item.downloadStatus = '已下载';
            skippedCount++;
            updatedCount++;
            
            // 更新 JSON
            await fs.writeJson(URLS_OUTPUT_FILE, data, { spaces: 2 });
            continue;
          } else if (remoteSize && localSize !== remoteSize) {
            console.log(`  ⚠ 文件大小不一致，将重新下载`);
            // 删除旧文件
            try {
              await fs.remove(localFilePath);
              console.log(`  已删除旧文件`);
            } catch (e) {
              console.warn(`  删除旧文件失败: ${e.message}`);
            }
          }
        } else {
          console.log(`  本地文件不存在，开始下载`);
        }
        
        // 下载文件
        if (filename) {
          try {
            await downloadAudio(audioUrl, filename);
            
            // 验证下载后的文件大小
            const finalStats = await fs.stat(localFilePath);
            const finalSize = finalStats.size;
            console.log(`  ✓ 下载完成，最终大小: ${formatBytes(finalSize)}`);
            
            item.downloaded = true;
            item.localFileSize = finalSize;
            item.downloadStatus = '已下载';
            item.downloadTime = new Date().toISOString();
            
            if (remoteSize && finalSize !== remoteSize) {
              console.warn(`  ⚠ 警告: 下载后文件大小与远程不一致`);
              item.downloadStatus = '已下载（大小不一致）';
            }
            
            downloadedCount++;
            updatedCount++;
            
            // 每10个保存一次进度
            if ((i + 1) % 10 === 0) {
              await fs.writeJson(URLS_OUTPUT_FILE, data, { spaces: 2 });
              console.log(`\n  [进度保存] 已处理 ${i + 1}/${audioList.length}`);
            }
            
          } catch (downloadError) {
            console.error(`  ✗ 下载失败: ${downloadError.message}`);
            item.downloaded = false;
            item.downloadStatus = '下载失败';
            item.downloadError = downloadError.message;
            errorCount++;
            updatedCount++;
          }
        } else {
          console.warn(`  ⚠ 无文件名，跳过下载`);
          skippedCount++;
        }
        
        // 添加延迟，避免请求过快
        await new Promise(resolve => setTimeout(resolve, 1000));
        
      } catch (error) {
        console.error(`  ✗ 处理失败: ${error.message}`);
        item.downloadStatus = '处理失败';
        item.downloadError = error.message;
        errorCount++;
        updatedCount++;
      }
    }
    
    // 最终保存
    await fs.writeJson(URLS_OUTPUT_FILE, data, { spaces: 2 });
    
    console.log(`\n✓ 处理完成！`);
    console.log(`  总计: ${audioList.length}`);
    console.log(`  已下载: ${downloadedCount}`);
    console.log(`  已跳过: ${skippedCount}`);
    console.log(`  失败: ${errorCount}`);
    console.log(`  已更新: ${updatedCount}`);
    console.log(`\n结果已保存到: ${URLS_OUTPUT_FILE}`);
    
  } catch (error) {
    console.error('\n发生错误:', error);
    throw error;
  }
}

/**
 * 主函数
 */
async function main() {
  let sharedBrowser = null;
  
  try {
    console.log('开始爬取 Castbox 音频...\n');
    console.log(`频道信息:`);
    console.log(`  名称: ${CHANNEL_INFO.name}`);
    console.log(`  ID: ${CHANNEL_INFO.id}`);
    console.log(`  目录: ${CHANNEL_INFO.dirName}`);
    console.log(`  URL: ${CHANNEL_URL}\n`);
    
    // 创建共享的浏览器实例以提高效率
    sharedBrowser = await puppeteer.launch(getPuppeteerLaunchOptions());
    
    // 忽略浏览器级别的错误
    sharedBrowser.on('disconnected', () => {
      console.warn('浏览器连接断开');
    });
    
    // 1. 获取所有音频链接
    const audioLinks = await getAudioLinks();
    
    if (audioLinks.length === 0) {
      console.log('未找到任何音频链接，请检查页面结构或网络连接');
      return;
    }
    
    console.log(`\n找到 ${audioLinks.length} 个音频，开始处理...\n`);
    
    // 如果设置了起始索引，从指定位置开始
    if (START_INDEX > 0) {
      console.log(`⚠ 从索引 ${START_INDEX} 开始下载（跳过前 ${START_INDEX} 个）\n`);
    }
    
    // 2. 遍历每个链接，获取音频地址并下载
    for (let i = START_INDEX; i < audioLinks.length; i++) {
      const link = audioLinks[i];
      console.log(`\n[${i + 1}/${audioLinks.length}] 处理: ${link}`);
      
      try {
        // 如果浏览器已关闭，重新创建
        if (!sharedBrowser || !sharedBrowser.isConnected()) {
          console.log('重新创建浏览器实例...');
          sharedBrowser = await puppeteer.launch(getPuppeteerLaunchOptions());
        }
        
        // 获取音频地址（使用共享的浏览器实例）
        const audioUrl = await getAudioUrl(link, sharedBrowser);
        
        if (!audioUrl) {
          console.log(`  ✗ 未找到音频地址，跳过`);
          continue;
        }
        
        console.log(`  ✓ 找到音频地址: ${audioUrl}`);
        
        // 生成文件名
        const urlParts = audioUrl.split('/');
        const originalFilename = urlParts[urlParts.length - 1] || `audio_${i + 1}.m4a`;
        const safeFilename = sanitizeFilename(decodeURIComponent(originalFilename));
        
        // 检查文件是否已存在
        const filePath = path.join(DOWNLOAD_DIR, safeFilename);
        if (await fs.pathExists(filePath)) {
          console.log(`  ⚠ 文件已存在，跳过: ${safeFilename}`);
          continue;
        }
        
        // 下载音频
        await downloadAudio(audioUrl, safeFilename);
        
        // 添加延迟，避免请求过快
        await new Promise(resolve => setTimeout(resolve, 1000));
        
      } catch (error) {
        // 记录详细错误信息
        console.error(`\n  [错误详情] 处理第 ${i + 1} 个音频时出错:`);
        console.error(`  [错误类型] ${error.constructor.name}`);
        console.error(`  [错误消息] ${error.message}`);
        if (error.stack) {
          console.error(`  [错误堆栈] ${error.stack.split('\n').slice(0, 3).join('\n')}`);
        }
        
        // 忽略 WebSocket 相关错误
        if (error.message && (
          error.message.includes('Target closed') ||
          error.message.includes('Protocol error') ||
          error.message.includes('socket hang up') ||
          error.message.includes('ECONNRESET')
        )) {
          console.warn(`  ⚠ 连接错误，跳过: ${error.message}`);
          continue;
        }
        
        // 下载超时或失败，继续下一个
        if (error.message && (
          error.message.includes('下载超时') ||
          error.message.includes('timeout') ||
          error.message.includes('ETIMEDOUT') ||
          error.message.includes('ECONNRESET')
        )) {
          console.warn(`  ⚠ 下载超时或失败，跳过: ${error.message}`);
          continue;
        }
        
        console.error(`  ✗ 处理失败，继续下一个: ${error.message}`);
        continue;
      }
    }
    
    console.log('\n✓ 所有任务完成！');
    console.log(`音频文件保存在: ${DOWNLOAD_DIR}`);
    
  } catch (error) {
    // 记录主函数级别的错误
    console.error('\n[主函数错误] 发生未捕获的错误:');
    console.error(`[错误类型] ${error.constructor.name}`);
    console.error(`[错误消息] ${error.message}`);
    if (error.stack) {
      console.error(`[错误堆栈]\n${error.stack}`);
    }
    
    // 忽略 WebSocket 连接错误
    if (error.message && (
      error.message.includes('Target closed') ||
      error.message.includes('Protocol error') ||
      error.message.includes('socket hang up') ||
      error.message.includes('ECONNRESET')
    )) {
      console.warn('连接错误（可忽略）:', error.message);
    } else {
      console.error('发生严重错误，程序可能已停止:', error);
    }
  } finally {
    // 关闭浏览器
    if (sharedBrowser) {
      try {
        await sharedBrowser.close();
      } catch (e) {
        // 忽略关闭错误
      }
    }
  }
}

// 运行主函数，添加全局错误处理
if (GET_URLS_ONLY) {
  // 只获取音频地址列表
  getAllAudioUrls().catch((error) => {
    console.error('\n[未捕获的异常] 程序异常退出:');
    console.error(`[错误类型] ${error.constructor.name}`);
    console.error(`[错误消息] ${error.message}`);
    if (error.stack) {
      console.error(`[错误堆栈]\n${error.stack}`);
    }
    process.exit(1);
  });
} else if (DOWNLOAD_FROM_JSON) {
  // 根据 audio_urls.json 下载并更新文件大小信息
  downloadFromJson().catch((error) => {
    console.error('\n[未捕获的异常] 程序异常退出:');
    console.error(`[错误类型] ${error.constructor.name}`);
    console.error(`[错误消息] ${error.message}`);
    if (error.stack) {
      console.error(`[错误堆栈]\n${error.stack}`);
    }
    process.exit(1);
  });
} else {
  // 正常下载流程
  main().catch((error) => {
    console.error('\n[未捕获的异常] 程序异常退出:');
    console.error(`[错误类型] ${error.constructor.name}`);
    console.error(`[错误消息] ${error.message}`);
    if (error.stack) {
      console.error(`[错误堆栈]\n${error.stack}`);
    }
    process.exit(1);
  });
}

// 捕获未处理的 Promise 拒绝
process.on('unhandledRejection', (reason, promise) => {
  console.error('\n[未处理的 Promise 拒绝]');
  console.error('原因:', reason);
  console.error('Promise:', promise);
});

// 捕获未捕获的异常
process.on('uncaughtException', (error) => {
  console.error('\n[未捕获的异常]');
  console.error(`[错误类型] ${error.constructor.name}`);
  console.error(`[错误消息] ${error.message}`);
  if (error.stack) {
    console.error(`[错误堆栈]\n${error.stack}`);
  }
  process.exit(1);
});

