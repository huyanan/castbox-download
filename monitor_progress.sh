#!/bin/bash

# 监控获取音频链接的进度

while true; do
    clear
    echo "=== 音频链接获取进度监控 ==="
    echo ""
    
    if [ -f audio_urls.json ]; then
        # 使用 node 读取 JSON
        node -e "
            const fs = require('fs');
            try {
                const data = JSON.parse(fs.readFileSync('audio_urls.json', 'utf8'));
                const success = data.success || 0;
                const total = data.total || 0;
                const failed = data.failed || 0;
                const percent = total > 0 ? ((success / total) * 100).toFixed(1) : 0;
                
                console.log('总计:', total);
                console.log('成功:', success);
                console.log('失败:', failed);
                console.log('进度:', percent + '%');
                console.log('剩余:', (total - success) + ' 个');
                console.log('');
                console.log('最后更新时间:', data.timestamp || '未知');
            } catch (e) {
                console.log('读取进度文件出错:', e.message);
            }
        "
    else
        echo "进度文件还未生成..."
    fi
    
    echo ""
    echo "按 Ctrl+C 退出监控"
    echo "程序正在后台运行..."
    sleep 5
done

