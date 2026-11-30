# 毛毛的小房间 · dogmaomao

一个在电脑、手机、平板浏览器里陪伴你的小狗。纯静态 HTML/CSS/JavaScript，适用于 GitHub Pages，无需账号、数据库或第三方运行时依赖。

## 互动

- 轻点小狗 / 摸摸头：一次歪头、冒爱心。
- 双击 / 开心蹦跳：举爪跳跃；按住拖动：抱起来放到另一处。
- 喂骨头、散步、小跑、伸懒腰、睡觉、安静坐着、自由活动。
- 昼夜场景、三档尺寸、暂停、轻柔模式、电脑鼠标跟随。
- 偏好保存在当前浏览器，不跨设备同步。页面不在前台时停止动画。

## 本地预览

在当前目录运行 `python3 -m http.server 8765`，打开 `http://localhost:8765`。请用 HTTP 服务预览，ES 模块不能直接用 file:// 打开。

## GitHub Pages

把这些文件放到仓库根目录。在仓库 Settings → Pages 中选择 **Deploy from a branch → main → /(root)** 并保存。所有资源使用相对路径，兼容 `https://X-Chen97.github.io/dogmaomao/`。

## 新动作图

透明 PNG 放在 `assets/sprites/`。动作顺序和时长由该目录的 `manifest.json` 配置；增加帧数时保持动作周期时长，即可补足中间动作，而不是改变速度。保持角色比例、320×320 画布和脚底位置一致。无需替换现有界面代码。

`pet-engine.js` 管理动画与触屏/鼠标互动，`app.js` 管理界面和偏好，`styles.css` 管理房间样式。

本项目使用用户提供的小狗素材。
