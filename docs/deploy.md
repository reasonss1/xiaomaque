# 把小麻雀部署到自己的服务器

只在一台电脑上使用，按[快速开始](../README.md#快速开始)启动即可。下面以一台 Linux 服务器、一个独立域名和同机 Caddy 为例。部署完成后，手机和电脑都可通过浏览器访问同一份私库。

```text
浏览器 → https://notes.example.com/library/ → Caddy → 127.0.0.1:3789
                                                         └── ~/.xiaomaque/
```

将全文的 `notes.example.com` 换成自己的域名。示例假定系统已安装 Git、Node.js 22.16 或更高版本、npm、systemd 和 Caddy。域名需指向服务器，Caddy 能使用 80、443 端口。已经有 HTTPS 代理时，沿用现有代理即可。

## 1. 准备应用

用同一个普通用户完成安装、初始化和日常运行。在仓库的 Code 菜单复制克隆地址，运行 `git clone <克隆地址> ~/xiaomaque`，或将源码 ZIP 解压到 `~/xiaomaque`。数据放在该用户的 `~/.xiaomaque`。不要把数据目录放进仓库或静态网站目录。

```sh
cd ~/xiaomaque
node --version
command -v node
npm ci --omit=dev
```

如果是**全新安装**，运行一次初始化并保存终端输出的随机密码。

```sh
npm run setup
```

如果已有本机私库，跳过初始化，按[备份和搬迁](#备份和搬迁)迁入整个数据目录。若只有语雀导出包，先完成部署，登录后再[从浏览器导入](migrate.md)。

## 2. 让 systemd 管理进程

创建用户服务目录。

```sh
mkdir -p ~/.config/systemd/user
```

把下面的内容保存为 `~/.config/systemd/user/xiaomaque.service`。将 `ExecStart` 中的 `/usr/bin/node` 改成上一步 `command -v node` 输出的实际路径。`%h` 表示运行用户的主目录。

```ini
[Unit]
Description=Xiaomaque private notebook

[Service]
Type=simple
WorkingDirectory=%h/xiaomaque
Environment=XMQ_HOME=%h/.xiaomaque
Environment=XMQ_ORIGIN=https://notes.example.com
Environment=XMQ_PORT=3789
ExecStart=/usr/bin/node %h/xiaomaque/server.mjs
Restart=on-failure
RestartSec=5
UMask=0077

[Install]
WantedBy=default.target
```

`XMQ_ORIGIN` 必须与浏览器访问的协议、域名和端口一致，不带 `/library/`。如果使用非标准 HTTPS 端口，例如 8443，写成 `https://notes.example.com:8443`。自定义 `XMQ_HOME` 时，初始化和运行时要指向同一目录。

```sh
systemctl --user daemon-reload
systemctl --user enable --now xiaomaque.service
systemctl --user status xiaomaque.service --no-pager
```

要让用户服务在开机时启动、退出 SSH 后继续运行，可以用 `sudo loginctl enable-linger "$USER"`。具体行为见 [systemd 用户管理说明](https://www.freedesktop.org/software/systemd/man/latest/loginctl.html)。同一数据目录只运行一个进程，交给 systemd 后请勿同时运行 `npm start`。

## 3. 用 Caddy 提供 HTTPS

将以下站点块添加到同机 Caddy 的配置文件，保留其他站点的配置。使用独立域名时，根路径也会由小麻雀引导到 `/library/`。

```caddyfile
notes.example.com {
	reverse_proxy 127.0.0.1:3789
}
```

如果你使用标准系统服务和 `/etc/caddy/Caddyfile`，先检查配置，成功后再加载。

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

Caddy 可以处理[自动 HTTPS](https://caddyserver.com/docs/automatic-https)和[反向代理](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)。不需要对外开放 3789 端口。使用其他代理时，保留原始 Host、协议和完整的 `/library/` 路径，确保请求体限制足够容纳计划上传的 ZIP。

## 4. 验证部署

1. 打开 `https://notes.example.com/library/`，检查证书正常并能登录。另开无痕窗口，应回到登录页。
2. 导入一篇测试笔记，检查搜索、图片和编辑保存。重启服务后重新登录，确认内容仍在。
3. 如果能打开页面却无法登录，核对 `XMQ_ORIGIN`、代理传入的协议和浏览器实际地址。如果出现 413，检查代理和[上传大小限制](migrate.md#上传前先看大小)。

查看最近的应用日志可用 `journalctl --user -u xiaomaque.service -n 50 --no-pager`。分享排错信息前请先清理日志中的私人内容。

### 连接 AI 客户端

从 0.3.0 开始，网页和 AI 接入功能（MCP）共用同一服务，不需要额外端口。上面的代理配置也适用于 `/library/mcp`。如果使用其他代理，请保留 `Authorization` 和原始 Host 请求头，避免将认证信息写入日志。部署或升级不会自动创建访问密钥。登录后按 [AI 接入指南](mcp.md)为客户端单独授权。

## 备份和搬迁

默认配置目录包括 `secrets.json`、`projects.json` 和 `data/`。里面有数据库、版本、项目关联、附件和访问令牌所用的加密密钥。**整个目录一起备份**。单篇导出不含完整历史和整理信息。笔记和附件没有端到端加密，请限制本机访问并加密保存备份。

使用上面的用户服务和默认目录时，先等导入或同步任务结束，再运行以下命令。若是终端运行的本机实例，先用 Ctrl+C 停止应用，省略 `systemctl` 命令。

```sh
systemctl --user stop xiaomaque.service
umask 077
backup=$(mktemp "$HOME/xiaomaque-backup-XXXXXXXX")
tar -C "$HOME" -czf "$backup" .xiaomaque
tar -tzf "$backup" >/dev/null
printf '%s\n' "$backup"
systemctl --user start xiaomaque.service
```

上面的归档是压缩文件，未加密。记录输出的路径，将归档安全保存到独立位置。Windows 用户可在停止应用后完整复制 `%USERPROFILE%\.xiaomaque`，包括子目录。

**恢复到新机器**时，先安装相同版本的代码及依赖，不运行 `setup`。确认目标应用已停止、目标数据目录尚不存在。将归档路径换成实际值后，使用运行应用的用户解压。

```sh
backup="$HOME/xiaomaque-backup-XXXXXXXX"
test ! -e "$HOME/.xiaomaque" && tar -C "$HOME" -xzf "$backup"
```

确认目录和文件归属正确再启动服务。用原密码登录，核对知识库数量、抽查正文、图片和历史版本。如果目标位置已有数据，先单独备份，恢复到另一个空目录并调整 `XMQ_HOME`，避免把两份库混在一起。

还原后要复核「设置 → AI 接入」。数据库会恢复到备份时的授权状态，在备份之后撤销的密钥可能重新生效，请在允许外部客户端访问前撤销不再需要的授权。

## 升级

先备份数据并记下当前 `git rev-parse HEAD`。使用 Git 安装时，在源码目录停止应用，依次执行 `git pull --ff-only` 和 `npm ci --omit=dev`，成功后再启动。不需要重新初始化。升级失败时，切回原代码和对应依赖，必要时用升级前的备份在空目录恢复。

从 0.2.0 升级到 0.3.0 时，首次启动会自动添加本地知识库、目录整理和 AI 接入所需的表与视图。沿用现有 `XMQ_HOME`，无需重导笔记。升级后先核对登录、笔记、历史版本和图片，再为需要的客户端开通权限。

升级到 0.5.0 时，首次启动会建立知识库排序、回收站和跨库移动所需的表，并更新笔记和知识库视图。请在停止服务后备份原配置和数据库，保留原有附件目录。升级后先核对知识库数量和笔记目录，再核对 AI 接入的授权范围。网页新建的知识库需要单独授权。
