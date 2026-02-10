import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * 从音频URL中提取音频名称
 */
function extractAudioName(audioUrl, episodeUrl, filename) {
  if (!audioUrl) return null;

  try {
    // 方法1: 从URL路径的最后部分提取（URL编码的中文文件名）
    // 格式: http://.../item/.../%E3%80%8A%E5%85%AB%E4%BB%99...m4a
    const urlParts = audioUrl.split('/');
    const lastPart = urlParts[urlParts.length - 1];
    
    // 如果最后部分包含URL编码的中文（%开头）
    if (lastPart.includes('%')) {
      // 提取文件名部分（去掉查询参数）
      const fileNamePart = lastPart.split('?')[0];
      try {
        const decoded = decodeURIComponent(fileNamePart);
        // 如果解码后包含中文，使用它
        if (/[\u4e00-\u9fa5]/.test(decoded)) {
          // 去掉扩展名
          return decoded.replace(/\.(m4a|mp3|mp4)$/i, '');
        }
      } catch (e) {
        // 解码失败，继续其他方法
      }
    }

    // 方法2: 从URL路径中提取文件名（如 ximalaya 格式）
    // 格式: https://jt.ximalaya.com//GKwRIW4M3yfSAQ-mXgQvt1-e.m4a?...
    const pathMatch = audioUrl.match(/\/([^\/?]+\.(m4a|mp3|mp4))(?:\?|$)/i);
    if (pathMatch) {
      const urlFileName = pathMatch[1];
      // 如果文件名是随机字符串（如 GKwRIW4M3yfSAQ-mXgQvt1-e.m4a），尝试从episodeUrl提取
      if (urlFileName.length < 30 && !/[\u4e00-\u9fa5]/.test(urlFileName)) {
        // 从episodeUrl提取标题
        if (episodeUrl) {
          // 匹配格式: episode/VOL.368-换个活法儿（先导）-id4156414-id863341583
          // 提取: VOL.368-换个活法儿（先导）
          const episodeMatch = episodeUrl.match(/episode\/(.+?)(?:-id\d+){1,2}$/);
          if (episodeMatch) {
            let title = decodeURIComponent(episodeMatch[1]);
            // 清理可能的URL编码字符
            title = title.replace(/%20/g, ' ').replace(/%2D/g, '-');
            // 去掉末尾的-id数字（如果还有）
            title = title.replace(/-id\d+$/, '');
            return title;
          }
        }
        // 如果episodeUrl也没有，使用filename
        if (filename && filename !== urlFileName) {
          return filename.replace(/\.(m4a|mp3|mp4)$/i, '');
        }
        return urlFileName.replace(/\.(m4a|mp3|mp4)$/i, '');
      }
      return urlFileName.replace(/\.(m4a|mp3|mp4)$/i, '');
    }

    // 方法3: 使用现有的filename字段
    if (filename) {
      return filename.replace(/\.(m4a|mp3|mp4)$/i, '');
    }

    // 方法4: 从episodeUrl提取
    if (episodeUrl) {
      const episodeMatch = episodeUrl.match(/episode\/(.+?)(?:-id\d+){1,2}$/);
      if (episodeMatch) {
        let title = decodeURIComponent(episodeMatch[1]);
        // 清理可能的URL编码字符
        title = title.replace(/%20/g, ' ').replace(/%2D/g, '-');
        // 去掉末尾的-id数字（如果还有）
        title = title.replace(/-id\d+$/, '');
        return title;
      }
    }

    return null;
  } catch (error) {
    console.warn(`提取音频名称失败: ${error.message}`);
    return null;
  }
}

/**
 * 处理JSON文件，添加audioName字段
 */
async function processJsonFile(jsonFilePath) {
  try {
    console.log(`\n处理文件: ${jsonFilePath}`);
    
    const data = await fs.readJson(jsonFilePath);
    const urls = data.urls || [];
    
    let updatedCount = 0;
    
    for (const item of urls) {
      // 重新提取音频名称（即使已存在也重新提取，以清理后缀）
      const audioName = extractAudioName(
        item.audioUrl,
        item.episodeUrl,
        item.filename
      );
      
      if (audioName) {
        const oldName = item.audioName;
        item.audioName = audioName;
        // 如果名称有变化，计数
        if (oldName !== audioName) {
          updatedCount++;
        }
      } else if (!item.audioName) {
        // 如果提取失败且原来没有名称，计数
        updatedCount++;
      }
    }
    
    // 保存更新后的数据
    await fs.writeJson(jsonFilePath, data, { spaces: 2 });
    
    console.log(`✓ 完成: 更新了 ${updatedCount} 个音频名称`);
    console.log(`  总计: ${urls.length} 个音频`);
    
    return { total: urls.length, updated: updatedCount };
  } catch (error) {
    console.error(`处理文件失败 ${jsonFilePath}:`, error.message);
    throw error;
  }
}

/**
 * 主函数
 */
async function main() {
  const jsonFiles = [
    path.join(__dirname, 'audio_urls.json'),
    path.join(__dirname, 'audio_urls_话茬儿杂谈-_-身边那些有趣的事_4156414.json')
  ];

  console.log('开始提取音频名称...\n');

  let totalUpdated = 0;
  let totalItems = 0;

  for (const jsonFile of jsonFiles) {
    if (await fs.pathExists(jsonFile)) {
      const result = await processJsonFile(jsonFile);
      totalUpdated += result.updated;
      totalItems += result.total;
    } else {
      console.warn(`文件不存在: ${jsonFile}`);
    }
  }

  console.log(`\n✅ 全部完成！`);
  console.log(`  总计处理: ${totalItems} 个音频`);
  console.log(`  更新名称: ${totalUpdated} 个`);
}

main().catch(error => {
  console.error('发生错误:', error);
  process.exit(1);
});

