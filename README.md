# 网易云听歌 · SillyTavern 服务器插件

配合酒馆助手脚本「网易云听歌」使用：扫码登录、我的歌单、喜欢、搜索、收藏到歌单、歌词。

## 安装（Termux / 电脑都一样）

```
cd SillyTavern/plugins
git clone https://github.com/chaiyawen978-dev/st-netease netease
```

然后打开 `SillyTavern/config.yaml`，把 `enableServerPlugins: false` 改成 `true`，重启酒馆。
启动日志里看到 `[netease] 网易云听歌插件已加载` 就好了。

## 更新

```
cd SillyTavern/plugins/netease
git pull
```

登录信息只保存在本机这个文件夹的 `cookie.json` 里，退出登录会删掉。
