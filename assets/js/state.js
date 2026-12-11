// ============ 共享状态 + 存储工具（无依赖的叶子模块） ============
// 跨模块读写的可变状态都收敛在这里（替代 window._ 与跨文件全局 let/const）。
// 用 state.xxx 属性读写：对象属性可变，规避 ES module 导入绑定只读的限制。
export const state = {
  _genMode: (function () { try { return localStorage.getItem('genMode') || 't2i'; } catch (e) { return 't2i'; } })(),
  _genAbort: null,          // 文生图生成中止控制器
  _countSel: 3,             // 生成数量 1–8
  sizeMode: { ratio: 'auto', res: '2K', cw: 1536, ch: 1536 },   // 尺寸模式（比例+分辨率）
  _stopGen: false,          // 文生图/批量生成「停止」标志
  _i2iRunning: false,       // 图生图批量生成进行中
  refImages: [],            // 图生图参考图相册（拍立得卡片数据）
  _refImage: null,          // 文生图/Agnes 单参考图（dataURL）
};

export function _ssGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
export function _ssSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
export function _ssGetJson(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
export function _ssSetJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }