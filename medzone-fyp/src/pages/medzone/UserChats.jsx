import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useSocket } from "../../context/SocketContext";
import chatService from "../../services/chat.service";
import "../../styles/chat.css";

function UserChats() {
    const { user } = useAuth();
    const { socket, onlineUsers, newMessageFlag } = useSocket();
    const [searchParams] = useSearchParams();

    const [conversations, setConversations] = useState([]);
    const [activeConv, setActiveConv] = useState(null);
    const [messages, setMessages] = useState([]);
    const [newMsg, setNewMsg] = useState("");
    const [loading, setLoading] = useState(true);
    const [msgLoading, setMsgLoading] = useState(false);
    const [isTyping, setIsTyping] = useState(false);
    const [uploadingImage, setUploadingImage] = useState(false);
    const [chatOpen, setChatOpen] = useState(false);
    const [search, setSearch] = useState("");
    const messagesEndRef = useRef(null);
    const typingTimeoutRef = useRef(null);
    const imageInputRef = useRef(null);
    const initialLoadDone = useRef(false);

    // Load conversations
    useEffect(() => {
        loadConversations();
    }, []);

    // Handle pharmacyId query parameter (from "Chat" button on pharmacy card)
    useEffect(() => {
        const pharmacyId = searchParams.get("pharmacyId");
        if (pharmacyId && !initialLoadDone.current && !loading) {
            initialLoadDone.current = true;
            handlePharmacyChat(pharmacyId);
        }
    }, [searchParams, loading]);

    const handlePharmacyChat = async (pharmacyId) => {
        try {
            const res = await chatService.createConversation(pharmacyId);
            const conv = res.data;
            // Check if already in list
            setConversations((prev) => {
                const exists = prev.find((c) => c._id === conv._id);
                if (exists) return prev;
                return [conv, ...prev];
            });
            openConversation(conv);
        } catch (err) {
            console.error(err);
        }
    };

    // Listen for new messages
    useEffect(() => {
        if (!newMessageFlag) return;
        const msg = newMessageFlag;

        if (activeConv && msg.conversationId === activeConv._id) {
            setMessages((prev) => [...prev, msg]);
            chatService.markAsRead(activeConv._id).catch(() => {});
        }

        loadConversations();
    }, [newMessageFlag]);

    // Listen for sent message confirmations
    useEffect(() => {
        if (!socket) return;

        const handleSent = (msg) => {
            if (activeConv && msg.conversationId === activeConv._id) {
                setMessages((prev) => {
                    if (prev.find((m) => m._id === msg._id)) return prev;
                    return [...prev, msg];
                });
            }
            loadConversations();
        };

        const handleTyping = ({ conversationId }) => {
            if (activeConv && conversationId === activeConv._id) {
                setIsTyping(true);
            }
        };

        const handleStopTyping = ({ conversationId }) => {
            if (activeConv && conversationId === activeConv._id) {
                setIsTyping(false);
            }
        };

        socket.on("messageSent", handleSent);
        socket.on("userTyping", handleTyping);
        socket.on("userStopTyping", handleStopTyping);

        return () => {
            socket.off("messageSent", handleSent);
            socket.off("userTyping", handleTyping);
            socket.off("userStopTyping", handleStopTyping);
        };
    }, [socket, activeConv]);

    // Auto-scroll
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages, isTyping]);

    const loadConversations = async () => {
        try {
            const res = await chatService.getConversations();
            setConversations(res.data || []);
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    const openConversation = async (conv) => {
        setActiveConv(conv);
        setChatOpen(true);
        setMsgLoading(true);
        setIsTyping(false);
        try {
            const res = await chatService.getMessages(conv._id);
            setMessages(res.data || []);
            await chatService.markAsRead(conv._id);
            setConversations((prev) =>
                prev.map((c) =>
                    c._id === conv._id ? { ...c, unreadCount: 0 } : c
                )
            );
        } catch (err) {
            console.error(err);
        } finally {
            setMsgLoading(false);
        }
    };

    const sendMessage = () => {
        if (!newMsg.trim() || !activeConv || !socket) return;

        const receiverUser = activeConv.participants.find(
            (p) => p._id !== user._id
        );
        if (!receiverUser) return;

        socket.emit("sendMessage", {
            conversationId: activeConv._id,
            receiverId: receiverUser._id,
            content: newMsg.trim(),
        });

        setNewMsg("");

        socket.emit("stopTyping", {
            conversationId: activeConv._id,
            receiverId: receiverUser._id,
        });
    };

    const handleImageButtonClick = () => {
        imageInputRef.current?.click();
    };

    const handleImageUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file || !activeConv) return;

        const receiverUser = activeConv.participants.find(
            (p) => p._id !== user._id
        );
        if (!receiverUser) return;

        try {
            setUploadingImage(true);
            const res = await chatService.sendImageMessage({
                conversationId: activeConv._id,
                receiverId: receiverUser._id,
                imageFile: file,
            });

            if (res?.data) {
                setMessages((prev) => [...prev, res.data]);
                loadConversations();
            }
        } catch (err) {
            console.error(err);
        } finally {
            setUploadingImage(false);
            e.target.value = "";
        }
    };

    const handleInputChange = (e) => {
        setNewMsg(e.target.value);

        if (!activeConv || !socket) return;

        const receiverUser = activeConv.participants.find(
            (p) => p._id !== user._id
        );
        if (!receiverUser) return;

        socket.emit("typing", {
            conversationId: activeConv._id,
            receiverId: receiverUser._id,
        });

        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => {
            socket.emit("stopTyping", {
                conversationId: activeConv._id,
                receiverId: receiverUser._id,
            });
        }, 2000);
    };

    const handleKeyPress = (e) => {
        if (e.key === "Enter") sendMessage();
    };

    const formatTime = (date) => {
        return new Date(date).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
        });
    };

    const formatDate = (date) => {
        const d = new Date(date);
        const today = new Date();
        if (d.toDateString() === today.toDateString()) return "Today";
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);
        if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
        return d.toLocaleDateString();
    };

    const getOtherParticipant = (conv) => {
        return conv.participants?.find((p) => p._id !== user?._id);
    };

    const getDisplayName = (participant) => {
        if (!participant) return "Pharmacy";
        if (participant.role === "pharmacist" && participant.pharmacyName) {
            return participant.pharmacyName;
        }
        return participant.name || "Pharmacy";
    };

    const getInitials = (name) => {
        if (!name) return "?";
        return name
            .split(" ")
            .map((w) => w[0])
            .join("")
            .toUpperCase()
            .slice(0, 2);
    };

    const getMediaUrl = (url) => {
        if (!url) return "";
        if (url.startsWith("http://") || url.startsWith("https://")) return url;
        return `http://localhost:5000${url}`;
    };

    const filteredConversations = conversations.filter((conv) => {
        const other = getOtherParticipant(conv);
        if (!other) return false;
        const displayName = getDisplayName(other);
        return displayName.toLowerCase().includes(search.toLowerCase());
    });

    // Group messages by date
    const groupedMessages = [];
    let lastDate = "";
    messages.forEach((msg) => {
        const msgDate = formatDate(msg.createdAt);
        if (msgDate !== lastDate) {
            groupedMessages.push({ type: "date", date: msgDate });
            lastDate = msgDate;
        }
        groupedMessages.push({ type: "message", data: msg });
    });

    return (
        <div className={`chat-page ${chatOpen ? "chat-open" : ""}`}>
            {/* Sidebar */}
            <div className="chat-sidebar">
                <div className="chat-sidebar-header">
                    <h3>
                        <i className="bi bi-chat-dots-fill"></i> My Chats
                    </h3>
                </div>
                <div className="chat-search">
                    <input
                        type="text"
                        placeholder="Search pharmacies..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                    />
                </div>
                <div className="conversation-list">
                    {loading && (
                        <div className="skeleton-list">
                            {[1, 2, 3].map((i) => (
                                <div className="skeleton-list-item" key={i}>
                                    <div className="skeleton-avatar"></div>
                                    <div className="skeleton-text">
                                        <div className="skeleton-line medium"></div>
                                        <div className="skeleton-line short"></div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                    {!loading && filteredConversations.length === 0 && (
                        <div className="no-conversations">
                            <i className="bi bi-chat-square-text"></i>
                            <p>No conversations yet</p>
                            <p style={{ fontSize: "0.8rem" }}>
                                Start a chat from the Pharmacies page
                            </p>
                        </div>
                    )}
                    {filteredConversations.map((conv) => {
                        const other = getOtherParticipant(conv);
                        const displayName = getDisplayName(other);
                        const isOnline = onlineUsers.includes(other?._id);
                        return (
                            <div
                                key={conv._id}
                                className={`conversation-item ${
                                    activeConv?._id === conv._id ? "active" : ""
                                }`}
                                onClick={() => openConversation(conv)}
                            >
                                <div className="conversation-avatar">
                                    {getInitials(displayName)}
                                    {isOnline && (
                                        <div className="avatar-online-dot"></div>
                                    )}
                                </div>
                                <div className="conversation-info">
                                    <div className="conversation-name">
                                        <span>{displayName}</span>
                                        <span className="conversation-time">
                                            {conv.lastMessageAt
                                                ? formatTime(conv.lastMessageAt)
                                                : ""}
                                        </span>
                                    </div>
                                    <div className="conversation-preview">
                                        <span>
                                            {conv.lastMessage ||
                                                "No messages yet"}
                                        </span>
                                        {conv.unreadCount > 0 && (
                                            <span className="unread-badge">
                                                {conv.unreadCount}
                                            </span>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* Chat Main */}
            <div className="chat-main">
                {!activeConv ? (
                    <div className="chat-empty-state">
                        <i className="bi bi-chat-heart"></i>
                        <h3>Your Pharmacy Chats</h3>
                        <p>
                            Select a conversation or start a new chat from the
                            Pharmacies page
                        </p>
                    </div>
                ) : (
                    <>
                        <div className="chat-main-header">
                            <button
                                className="chat-back-btn"
                                onClick={() => setChatOpen(false)}
                            >
                                <i className="bi bi-arrow-left"></i>
                            </button>
                            <div className="conversation-avatar">
                                {getInitials(
                                    getDisplayName(
                                        getOtherParticipant(activeConv)
                                    )
                                )}
                                {onlineUsers.includes(
                                    getOtherParticipant(activeConv)?._id
                                ) && <div className="avatar-online-dot"></div>}
                            </div>
                            <div className="chat-header-info">
                                <h4>
                                    {getDisplayName(
                                        getOtherParticipant(activeConv)
                                    )}
                                </h4>
                                <span
                                    className={
                                        onlineUsers.includes(
                                            getOtherParticipant(activeConv)?._id
                                        )
                                            ? ""
                                            : "offline-text"
                                    }
                                >
                                    {onlineUsers.includes(
                                        getOtherParticipant(activeConv)?._id
                                    )
                                        ? "Online"
                                        : "Offline"}
                                </span>
                            </div>
                        </div>

                        <div className="chat-messages">
                            {msgLoading && (
                                <div className="chat-empty-state">
                                    <p>Loading messages...</p>
                                </div>
                            )}
                            {groupedMessages.map((item, idx) =>
                                item.type === "date" ? (
                                    <div
                                        key={`date-${idx}`}
                                        className="date-separator"
                                    >
                                        <span>{item.date}</span>
                                    </div>
                                ) : (
                                    <div
                                        key={item.data._id}
                                        className={`message-bubble ${
                                            item.data.sender?._id ===
                                                user?._id ||
                                            item.data.sender === user?._id
                                                ? "message-sent"
                                                : "message-received"
                                        }`}
                                    >
                                        {item.data.messageType === "image" ||
                                        item.data.imageUrl ? (
                                            <img
                                                src={getMediaUrl(item.data.imageUrl)}
                                                alt="Chat upload"
                                                className="chat-image"
                                            />
                                        ) : (
                                            item.data.content
                                        )}
                                        <div className="message-time">
                                            {formatTime(item.data.createdAt)}
                                        </div>
                                    </div>
                                )
                            )}
                            {isTyping && (
                                <div className="typing-indicator">
                                    <div className="typing-dot"></div>
                                    <div className="typing-dot"></div>
                                    <div className="typing-dot"></div>
                                </div>
                            )}
                            <div ref={messagesEndRef} />
                        </div>

                        <div className="chat-input-area">
                            <input
                                ref={imageInputRef}
                                type="file"
                                accept="image/*"
                                capture="environment"
                                style={{ display: "none" }}
                                onChange={handleImageUpload}
                            />
                            <button
                                className="btn-upload"
                                onClick={handleImageButtonClick}
                                disabled={!activeConv || uploadingImage}
                                title="Upload image"
                            >
                                <i className="bi bi-image-fill"></i>
                            </button>
                            <input
                                type="text"
                                placeholder="Type a message..."
                                value={newMsg}
                                onChange={handleInputChange}
                                onKeyPress={handleKeyPress}
                            />
                            <button
                                className="btn-send"
                                onClick={sendMessage}
                                disabled={!newMsg.trim() || uploadingImage}
                            >
                                <i className="bi bi-send-fill"></i>
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

export default UserChats;
