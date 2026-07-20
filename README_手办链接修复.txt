手办链接修复版：
1. 卡片图片使用 image/image_url。
2. 点击卡片永远打开 https://myfigurecollection.net/item/数字。
3. 旧缓存若把静态图片网址写进 url，服务器会按 item_id 自动修正；没有 item_id 的坏数据会忽略。
4. 重新运行“更新手办数据.bat”可生成新缓存。
