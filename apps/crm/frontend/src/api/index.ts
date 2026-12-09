import axios from 'axios';
import { router } from '@/router/index';

const api = axios.create({
  baseURL: '/api/v1',
  timeout: 30000,
});

// Token có thể nằm ở localStorage (ghi nhớ) hoặc sessionStorage (phiên tạm).
function readToken(): string | null {
  return localStorage.getItem('token') || sessionStorage.getItem('token');
}

// JWT interceptor
api.interceptors.request.use((config) => {
  const token = readToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Response interceptor — handle 401
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Yêu cầu gửi đi khi chưa có token (hoặc bằng token cũ) mà về muộn, sau khi
      // vừa đăng nhập (vd link /demo), không được xoá token mới và đá về /login.
      const sent = String(error.config?.headers?.Authorization ?? '');
      const current = readToken();
      if (current && sent !== `Bearer ${current}`) return Promise.reject(error);
      if (router.currentRoute.value.path === '/demo') return Promise.reject(error);
      localStorage.removeItem('token');
      sessionStorage.removeItem('token');
      // Use Vue Router instead of hard reload to prevent redirect loops
      const currentPath = router.currentRoute.value.path;
      if (currentPath !== '/login' && currentPath !== '/setup') {
        router.replace('/login');
      }
    }
    return Promise.reject(error);
  },
);

export { api };
