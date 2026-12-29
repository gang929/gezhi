// 格纸是纯前端应用：数据只保存在用户浏览器的 localStorage 里。
// 这里的 Worker 只负责把 public/ 下的静态文件送出去，不提供任何后端接口（不做云端保存与协作）。
export default {
  async fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
