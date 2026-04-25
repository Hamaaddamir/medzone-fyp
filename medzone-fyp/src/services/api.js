import axios from 'axios';

const api = axios.create({
    baseURL: 'http://localhost:5000/api',
    withCredentials: true, // Important for cookies
    headers: {
        'Content-Type': 'application/json',
    },
});

// Request interceptor
api.interceptors.request.use(
    (config) => {
        return config;
    },
    (error) => {
        return Promise.reject(error);
    }
);

// Response interceptor
api.interceptors.response.use(
    (response) => {
        return response;
    },
    (error) => {
        // Only redirect to login if:
        // 1. We get a 401 error
        // 2. We're not already on the login/signup page
        // 3. The request wasn't to check auth (getCurrentUser)
        if (error.response?.status === 401) {
            const currentPath = window.location.pathname;
            const isAuthPage = currentPath === '/login' || currentPath === '/signup' || currentPath === '/' || currentPath === '/login-admin';
            const isAuthCheck = error.config?.url?.includes('/auth/me');

            // Don't redirect if we're already on auth page or just checking auth status
            if (!isAuthPage && !isAuthCheck) {
                window.location.href = '/login';
            }
        }
        return Promise.reject(error);
    }
);

export default api;

