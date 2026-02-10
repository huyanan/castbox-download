#!/bin/bash

# 监控下载进度

cd "$(dirname "$0")"

while true; do
    clear
    echo "=== 音频下载进度监控 ==="
    echo ""
    
    # 检查程序是否在运行
    if pgrep -f "node index.js" > /dev/null; then
        echo "✓ 程序正在运行"
    else
        echo "✗ 程序未运行"
    fi
    
    echo ""
    
    # 读取进度
    node -e "
        const fs = require('fs');
        try {
            const d = JSON.parse(fs.readFileSync('audio_urls.json', 'utf8'));
            const urls = d.urls || [];
            const total = urls.length;
            const downloaded = urls.filter(u => u.downloaded === true).length;
            const failed = urls.filter(u => u.downloadStatus && u.downloadStatus.includes('失败')).length;
            const skipped = urls.filter(u => u.downloadStatus === '已下载').length;
            const downloading = urls.filter(u => !u.downloaded && u.audioUrl).length;
            const percent = total > 0 ? ((downloaded / total) * 100).toFixed(1) : 0;
            
            console.log('总计:', total);
            console.log('已下载:', downloaded);
            console.log('已跳过:', skipped);
            console.log('失败:', failed);
            console.log('待下载:', downloading);
            console.log('进度:', percent + '%');
            console.log('');
            
            if (downloaded >= total) {
                console.log('🎉 所有音频已下载完成！');
            } else {
                const remaining = total - downloaded;
                console.log('剩余:', remaining, '个音频');
            }
        } catch (e) {
            console.log('读取进度文件出错:', e.message);
        }
    " 2>/dev/null
    
    echo ""
    echo "按 Ctrl+C 退出监控"
    echo "程序正在后台运行..."
    sleep 5
done

