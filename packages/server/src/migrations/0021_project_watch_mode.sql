-- 0021：文件监听的项目级三态（2026-12-14 用户决策）
-- 背景：监听此前只有全局开关（watch_enabled），要么所有项目都监听、要么全都不监听；
-- 用户实际需要的是「全局默认关，但可以只盯某个项目」。与资源仓库（0011 的
-- agent_repo_mode）保持同一套三态语义：
--   NULL/'follow' = 跟随全局；'on' = 这个项目强制开；'off' = 这个项目强制关。
-- 只增列、不改存量：老库全部落 NULL（follow），行为与升级前一致。
ALTER TABLE projects ADD COLUMN watch_mode TEXT;
