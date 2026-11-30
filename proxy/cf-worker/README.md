# 0 元 Cloudflare Worker CORS 代理部署指南

脱离电脑本地 Node 后台后，iPad / 浏览器直接访问「仲英学辅」「彭康学导团」以及「坚果云 WebDAV」时会受到浏览器 CORS 同源策略限制。
部署此极简 Worker（Cloudflare 免费层每天 10 万次请求，0 元永久够用）即可彻底打通。

## 方式一：网页粘贴 1 分钟部署（无需命令行）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → 左侧 **Workers & Pages** → **Create Worker**。
2. 点击 **Edit Code**，把本目录下 `worker.ts` 的全部代码复制粘贴进去（删掉 TypeScript 类型注解或直接用方式二 `wrangler` 部署）。
3. 点击 **Deploy**，拿到类似 `https://xjtu-exam-studio-proxy.xxx.workers.dev` 的地址。
4. 打开 XJTU Exam Studio → **课程包 & 设置** → 粘贴到「双学辅与 WebDAV 代理地址」并保存即可！

## 方式二：命令行一键部署

```powershell
cd proxy/cf-worker
npx wrangler login
npx wrangler deploy
```

## 安全说明

`worker.ts` 内置严格域名白名单（仅允许 `zyxf.top`、`pkxdt.cn`、`jianguoyun.com`、`github.com` / `githubusercontent.com`），不会被外人当成开放代理滥用。
