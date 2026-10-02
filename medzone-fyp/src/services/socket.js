import { io } from 'socket.io-client';
import { BACKEND_ORIGIN } from './api';

const SOCKET_URL = BACKEND_ORIGIN;

let socket = null;

export const getSocket = () => {
    const token = localStorage.getItem('medzone_token');
    if (!socket) {
        socket = io(SOCKET_URL, {
            withCredentials: true,
            autoConnect: false,
            auth: {
                token: token || undefined,
            },
        });
    } else if (token && socket.auth) {
        socket.auth.token = token;
    }
    return socket;
};

export const connectSocket = () => {
    const s = getSocket();
    const token = localStorage.getItem('medzone_token');
    if (token && s.auth) {
        s.auth.token = token;
    }
    if (!s.connected) {
        s.connect();
    }
    return s;
};

export const disconnectSocket = () => {
    if (socket) {
        if (socket.connected) {
            socket.disconnect();
        }
        socket = null;
    }
};
