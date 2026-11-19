# SDD ledger — plan: taskbase/tasks/podcast-analysis-plan.md

Spec: spec/podcast-analysis-functional-spec.md。2026-11-17 用户授权开发。分支 feat/podcast-analysis。

Ruling: 用户已明确按既有详细规格开发，因此直接完成内部实施计划并执行，不重复索取阶段批准。
Ruling: 官方已验证 `deepseek-flash` 对应用户选定 V4.1 Flash；使用官方 API，关闭思考，JSON 输出。

- [x] Task 1：快照/内容契约
- [x] Task 2：持久记录/账本
- [x] Task 3：模型/生成
- [x] Task 4：平台/API
- [x] Task 5：Web
- [x] Task 6：全量/浏览器/审查/文档

Task 1～5 证据：2026-11-18 全量 Node 105/105；typecheck/JS syntax/diff check 通过；HTTP 实际平台租约+Web+替身模型全链路通过；Chrome 独立临时 profile 生成/阅读/引用/390px/任务列表通过。
修复 RED→GREEN：活动任务不能被100项历史遮挡；可信租约早于提交响应；取消断线后平台先完成对账；真实平台关闭终态409后读取结果；限流有限重试；语义复核疑点转待审。
Ruling: 超长原段连续拆成最多2000字符的快照片段，保留说话者、取消拆分段的精确时间 — 防止主题引用把整篇重新发进模型 — 代价是超长原段只能按段落定位。
Ruling: 明确429拒绝有限退避；响应丢失/5xx保留未知预算并停止自动调用 — 服务商不提供调用幂等查询，避免盲目重复计费 — 代价是部分暂时断线需要手动重试。
Ruling: 结构不安全的输出修订失败后仅保留失败记录；完整合法正文经模型发现疑点则保留待审稿 — 避免把非法引用当安全正文展示 — 代价是部分原始模型输出只能在受控持久数据中定位。
Ruling: 官方固定API接口；生成请求单次240KB、多层合并有界；Key只在同机Worker — 限定成本与上下文范围 — 极长内容可能因预算被拒绝，须新建调整后的修订。
Final review: 首次独立审查模型未启用而未运行；改用可用模型完成一次全功能只读审查：0 Critical / 4 Important / 0 Minor。
Final: fixed 旧Attempt产物不能用于新Attempt — analysis-recovery 上传后中断测试 RED→GREEN，新Attempt重新上传、模型调用仍5次。
Final: fixed 旧Worker可重新覆盖本地Attempt — 真实平台租约过期/重新领取/旧Worker迟到acquire及reserveCall测试 RED→GREEN；事务内核对平台状态/身份/租约。
Final: fixed 跨进程取消被progress复活与旧检查点写入 — 独立Node进程在assert/read和update之间争用SQLite的测试 RED→GREEN；所有检查+修改使用BEGIN IMMEDIATE。
Final: fixed 活动任务抢占默认旧可用稿 — Chrome创建新修订后从原稿默认入口进入的回归 RED→GREEN；默认latest优先，活动任务单独入口，显式ID不变。
Final: Ruling: 真实模型忠实度/提示词注入服从性、生产运行和实际账单/延迟不在替身验收范围 — 需获准样本与生产配置验证 — 代价是真实写作质量和费用仍未知，文档与页面明确未经人工复核。
Final: Ruling: 审查略过的超长段无时间、未知响应停止和极长输入拒绝沿用前述有界实现；预存README/spec/tools不改 — 已解释边界，避免扩大本次范围 — 代价仍是极长原段定位精度与中断后的手动重试。
Final verification: 2026-11-18 Node110/110，typecheck，前端JS syntax，diff check全部通过；Chrome320/390/768/1024/1440px、移动引用/焦点/Escape、生成/默认旧稿/取消/列表通过，完整截图已检查。测试无真实模型调用，未部署。

Final: additional fixed 平台短时离线时默认入口仍可阅读已保存解读 — analysis-preflight.test.ts RED→GREEN；禁止新任务但保留已有结果入口；最终全量110/110与Chrome复查通过。

2026-11-18 credential follow-up：按用户授权保存本机分析 Worker 私密配置（600/Git忽略/不入发布包），仅 npm worker:analysis 加载；DeepSeekClient改原生私有字段，新增2项安全测试RED→GREEN。最终Node112/112、typecheck、diff check通过；已核对真实配置加载与脱敏、未提交文件扫描和pack预览，不输出密钥。未启动真实生成或部署；不把聊天中提供的密钥标记为可长期安全使用，已建议轮换。

2026-11-18 live test follow-up：用户明确授权真实调用，官方模型列表200且含deepseek-flash。只读取得生产已保存138秒/709字符v2预告稿，在独立本地平台+Web+Worker运行。首轮52.049秒失败于摘要/引用约束；修复分阶段指令、摘要排除AI推论输入、短稿主题上限与引用数量错误反馈，提示词2.0.2，回归RED→GREEN。复测48.056秒succeeded，12次调用，输入25543/输出9571；42引用接口比对通过，原稿不变，未登录下载401。两轮共24次、输入50964/输出20392，日期峰值参考US$0.0397596，非实际账单。
Live quality: needs_revision — 全文核对发现说话者碎片造成活动名不完整、疑似错字改写不一致、性别代词推断、个别语义判断缺少必要引用、短稿扩写偏长。真实功能成功不标内容验收全通过，不再追加收费调用。原始响应/生成稿/账本和审阅副本保留Git忽略目录；生产未部署，未修改。

Live final verification: Node115/115、typecheck、diff check通过；独立Chrome生成/引用/默认旧稿/取消/任务列表和320～1440px通过。实际模型响应、导出及所有非忽略文件扫描未发现已配置密钥；测试目录600/700保护并排除Git。真实质量问题已在报告逐项列明，没有把模型自检成功作为人工通过。

Deployment follow-up 2026-11-18～19：用户明确授权部署。功能4454343，HTTP兼容修复409cb94，当前/opt/taskbase指向/opt/taskbase-release-409cb94。只上传git archive，密钥经SSH stdin传输600环境文件；备份恢复和新增5张表迁移演练通过，原有表摘要不变。暂停/恢复队列，最终四个服务running且NRestarts=0，三App Worker在线，285份原稿摘要不变、integrity_check=ok、日志无密钥命中。
Production canary：analysis-fd6775b9-53c1-45c2-9981-24ae05458f14，平台succeeded/业务review，61.233秒，11次请求，输入23460/输出12728，0未知用量，日期单价参考US$0.0223116。42引用及产物/下载摘要验证通过；内容待审不当作质量验收成功。
Deployment verification：116/116 Node、typecheck/语法/diff、依赖审计0已知漏洞、本地Chrome及生产隧道Chrome阅读/待审/引用/390px/列表通过。HTTP randomUUID兼容回归RED→GREEN。详细记录见docs/podcast-analysis-deployment-20261118.md。本地提交未推GitHub；README/spec/tools预存内容保留。
Deployment final browser：最终409cb94生产页面在非安全HTTP测试域名（通过SSH隧道）实测isSecureContext=false、无randomUUID时请求键合法，0控制台异常。直接公网浏览器被测试环境ERR_BLOCKED_BY_CLIENT拦截，未冒充该检查通过；公网curl健康200，登录及页面操作使用加密隧道。部署任务完成，内容状态待审仍如实保留。
