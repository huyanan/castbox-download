#!/bin/bash

# 自动下载脚本，自动解决问题直到下载完所有音频

cd "$(dirname "$0")"
# 若使用 nvm，取消下一行注释: source ~/.nvm/nvm.sh
# nvm use 18

MAX_RETRIES=10
RETRY_COUNT=0
TOTAL=163

echo "=== 自动下载音频文件 ==="
echo "目标: 下载所有 163 个音频文件"
echo ""

while [ $RETRY_COUNT -lt $MAX_RETRIES ]; do
    echo "--- 第 $((RETRY_COUNT + 1)) 次运行 ---"
    
    # 运行下载程序
    DOWNLOAD_FROM_JSON=true node index.js 2>&1 | tee castbox_download.log
    
    EXIT_CODE=$?
    
    # 检查进度
    DOWNLOADED=$(node -e "
        const fs = require('fs');
        try {
            const d = JSON.parse(fs.readFileSync('audio_urls.json', 'utf8'));
            const urls = d.urls || [];
            const downloaded = urls.filter(u => u.downloaded === true).length;
            console.log(downloaded);
        } catch (e) {
            console.log('0');
        }
    " 2>/dev/null)
    
    if [ -z "$DOWNLOADED" ]; then
        DOWNLOADED=0
    fi
    
    PERCENT=$(node -e "console.log((($DOWNLOADED / $TOTAL) * 100).toFixed(1))" 2>/dev/null)
    
    echo ""
    echo "当前进度: $DOWNLOADED / $TOTAL ($PERCENT%)"
    
    # 如果全部下载完成，退出
    if [ "$DOWNLOADED" -ge "$TOTAL" ]; then
        echo ""
        echo "🎉 所有音频已下载完成！"
        echo "  总计: $TOTAL"
        echo "  已下载: $DOWNLOADED"
        exit 0
    fi
    
    # 如果还有未下载的，继续重试
    REMAINING=$((TOTAL - DOWNLOADED))
    echo "剩余: $REMAINING 个音频未下载"
    
    RETRY_COUNT=$((RETRY_COUNT + 1))
    
    if [ $RETRY_COUNT -lt $MAX_RETRIES ]; then
        WAIT_TIME=$((RETRY_COUNT * 5))
        echo "等待 $WAIT_TIME 秒后重试..."
        sleep $WAIT_TIME
        echo ""
    fi
done

echo ""
echo "⚠ 已达到最大重试次数 ($MAX_RETRIES)"
echo "当前进度: $DOWNLOADED / $TOTAL ($PERCENT%)"
echo "剩余: $((TOTAL - DOWNLOADED)) 个音频未下载"

# 显示最后的状态
echo ""
echo "=== 最终状态 ==="
node -e "
    const fs = require('fs');
    try {
        const d = JSON.parse(fs.readFileSync('audio_urls.json', 'utf8'));
        const urls = d.urls || [];
        const downloaded = urls.filter(u => u.downloaded === true).length;
        const failed = urls.filter(u => u.downloadStatus && u.downloadStatus.includes('失败')).length;
        const skipped = urls.filter(u => u.downloadStatus === '已下载').length;
        console.log('已下载:', downloaded);
        console.log('已跳过:', skipped);
        console.log('失败:', failed);
    } catch (e) {
        console.log('无法读取状态');
    }
" 2>/dev/null

exit 1

