-- 0022：媒体索引补全（T-168）
--
-- 目标：卡片与灯箱不必「打开才知道时长/首帧」。
--   has_audio / animated：ffprobe 与字节嗅探结果（NULL=未探测或本机缺工具）
--   poster / poster_key：视频与动图首帧封面文件名 + 失效键（path|mtime|size）
--   probed_at：探测尝试时间（旧库回填用：NULL=未探测，失败也会写时间，避免每次启动重试）
-- 只增不改（C-34）：存量行全部落 NULL，由服务端启动后的后台回填补齐。
ALTER TABLE media_files ADD COLUMN has_audio INTEGER;
ALTER TABLE media_files ADD COLUMN animated INTEGER;
ALTER TABLE media_files ADD COLUMN poster TEXT;
ALTER TABLE media_files ADD COLUMN poster_key TEXT;
ALTER TABLE media_files ADD COLUMN probed_at TEXT;
