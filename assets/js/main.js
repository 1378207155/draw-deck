import './common.js';   // 顶层构建 9 个弹层 + 绑定数量胶囊（最先执行）
import './viewer.js';
import { initImage } from './image.js';
import { initVideo } from './video.js';
import { initBatch } from './batch.js';
import { initApp } from './init.js';

// 各面板初始化依赖弹层 DOM：弹层已在 common.js 顶层构建完成，这里按依赖顺序依次跑
initImage();
initVideo();
initBatch();
initApp();