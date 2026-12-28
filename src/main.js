import { createApp } from 'vue';
// 先引入基础样式，再引入 UnoCSS：同名优先级时工具类（如 hidden、flex-1）可以覆盖 main.css 里的组件默认值
import './styles/main.css';
import 'virtual:uno.css';
import App from './App.vue';

createApp(App).mount('#app');
