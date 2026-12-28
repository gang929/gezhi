// 第一版是纯前端应用：Worker 只负责把 public/ 下的静态文件送出去。
// 后续的云端保存接口（/api/...）会加在这里。
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
