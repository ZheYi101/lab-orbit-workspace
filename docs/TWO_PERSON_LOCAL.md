# 两人工作台本地使用

在学术日程中为同一次组会或试验选择 FSGlove 或机电，在时间线、周历和导出的日历中查看对应方向。在「资料库」里的文件资源管理器创建目录，上传可编辑 CAD、导出文件或 PDF，随后用另一台电脑的浏览器下载同一份文件。文献库仍按题名、作者或编号检索。

## 启动

本机试用已准备前端产物和虚拟环境。在仓库根目录用 `PORT=8767 bash start.sh` 启动，再打开 [本机试用地址](http://127.0.0.1:8767/)。`start.sh` 默认监听本机，并维护忽略同步的本地会话密钥。

其他电脑首次从源码准备环境时，安装 Node.js 24（含 npm）和 Python 3.12。在仓库根目录运行以下命令。

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --loop asyncio
```

Windows PowerShell 里用 `py -3.12 -m venv .venv` 创建环境，并把 `.venv/bin/python` 换成 `.\.venv\Scripts\python.exe`。前端命令相同。更新前端后重新运行构建。

从源码命令启动后访问 [8000 端口](http://127.0.0.1:8000)。首次访问时按向导创建管理员，用自己设置的邀请码让另一位同学注册。有需要可在账户设置中授予对方排期权限。此处启动命令只监听当前电脑，只有站点共享部署后，两个设备才会读写同一份数据。本地文件资源管理器的条目及文件内容均存入 SQLite，默认路径为 `backend/labhub.db`，也可在启动时通过 `LABHUB_DB_PATH` 指定。停服务后可以复制数据库备份。

## 用 Agent 存取文件和论文

命令输出 JSON，用浏览器中同一个账号认证。为当前终端设置 `LABORBIT_EMAIL` 和 `LABORBIT_PASSWORD`，也可以设置现有 `LABORBIT_TOKEN`。默认访问本机 8000 端口。打开本机试用实例时设置 `LABORBIT_URL=http://127.0.0.1:8767`。也可通过 `LABORBIT_URL` 或置于子命令前的 `--url` 指定。

```sh
python3 scripts/lab_agent.py --help
python3 scripts/lab_agent.py files
python3 scripts/lab_agent.py mkdir "HAB902"
python3 scripts/lab_agent.py upload ./R07.FCStd --parent 1
python3 scripts/lab_agent.py files --parent 1
python3 scripts/lab_agent.py download 2 --output ./R07-download.FCStd
python3 scripts/lab_agent.py papers --query DexEMG
python3 scripts/lab_agent.py paper-pdf 3 --output ./DexEMG.pdf
```

用实际结果中的 ID 替换示例数字。Windows 可以用 `py -3.12` 换掉 `python3`。每次上传一份文件，上限为 15 MiB。同一目录中已有同名项时，请给新文件使用版本名。下载默认使用原文件名，已存在的本地文件会保留。

若论文 PDF 上传到文件管理器，用 `files` 找它的 ID 后 `download`。若文献记录直接引用站内 PDF 或 arXiv，`paper-pdf` 查阅该文献后下载。只有出版社链接的条目会返回原始来源，供用户按已有访问权限打开。
