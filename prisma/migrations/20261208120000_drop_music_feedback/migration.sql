-- 移除音乐库与用户反馈：站点不再提供音乐搜索
DROP TABLE IF EXISTS "Feedback";
DROP TABLE IF EXISTS "Music";
DROP TYPE IF EXISTS "FeedbackStatus";
DROP TYPE IF EXISTS "FeedbackType";
