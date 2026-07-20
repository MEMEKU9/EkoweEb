EkoweEb Render 部署步骤

1. 把本文件夹内的全部文件上传到一个 GitHub 仓库根目录。
2. 打开 Render，选择 New → Blueprint。
3. 连接刚才的 GitHub 仓库。
4. Render 会读取 render.yaml，点击 Apply / Deploy。
5. 等部署完成，打开 Render 提供的 https://xxxx.onrender.com 地址。

说明：
- 服务器会监听 Render 提供的 PORT，并绑定 0.0.0.0。
- 本地仍可双击“启动EkoweEb.bat”运行。
- 免费实例长时间无人访问后可能休眠，第一次打开会稍慢。
- 阅读记录保存在浏览器 localStorage；电脑和手机不会自动同步。


手办数据更新：先在本机双击“更新手办数据.bat”，等待生成 figures_1990_2010.json，再 Commit + Push 到 GitHub。Render 只读取该 JSON，不再直接访问 MFC。
