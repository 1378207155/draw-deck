import { json } from './_lib.js';
// 健康检查端点：手动确认服务可用（前端 file:// 探测已随直开支持一并移除）
export async function onRequestGet() {
  return json(200, { ok: true });
}
