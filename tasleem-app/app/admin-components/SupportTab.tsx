import { useState, useMemo, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  TextInput, ActivityIndicator, KeyboardAvoidingView, Platform,
  Alert, Clipboard, Image, RefreshControl, Modal, Pressable,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import * as MediaLibrary from 'expo-media-library';
import * as FileSystem from 'expo-file-system/legacy';
import api from '../../src/lib/api';
import { toast } from '../../src/lib/toast';

const PRIMARY = '#0c6679';
const BG = '#f2f6f9';

const formatTime = (date: string) => {
  const d = date.endsWith('Z') || date.includes('+') ? date : date + 'Z';
  return new Date(d).toLocaleTimeString('ar-IQ', { hour: '2-digit', minute: '2-digit' });
};

const formatDate = (date: string) => {
  const d = date.endsWith('Z') || date.includes('+') ? date : date + 'Z';
  return new Date(d).toLocaleDateString('ar-IQ', { day: 'numeric', month: 'short' });
};

type SortType = 'recent' | 'unread' | 'most';

const ChatBubble = ({ item, nextItem, onLongPress, onImagePress }: any) => {
  const isAdmin = item.from_admin;
  const showDate = !nextItem || formatDate(item.created_at) !== formatDate(nextItem.created_at);

  return (
    <>
      {showDate && (
        <View style={s.dateDivider}>
          <Text style={s.dateDividerText}>{formatDate(item.created_at)}</Text>
        </View>
      )}
      <View style={[s.messageRow, isAdmin ? s.messageRowAdmin : s.messageRowUser]}>
        {!isAdmin && (
          <View style={s.userAvatar}>
            <Ionicons name="person" size={14} color="#fff" />
          </View>
        )}
        <TouchableOpacity
          style={s.bubbleWrap}
          onLongPress={() => item.message && onLongPress(item.message)}
          activeOpacity={0.85}>
          <View style={[s.bubble, isAdmin ? s.bubbleAdmin : s.bubbleUser]}>
            {item.image_url && (
              <TouchableOpacity
                activeOpacity={0.9}
                onPress={() => onImagePress(item.image_url)}>
                <Image source={{ uri: item.image_url }} style={s.messageImage} resizeMode="cover" />
              </TouchableOpacity>
            )}
            {!!item.message && (
              <Text style={[s.bubbleText, isAdmin ? s.bubbleTextAdmin : s.bubbleTextUser]}>
                {item.message}
              </Text>
            )}
            <Text style={[s.bubbleTime, isAdmin ? s.bubbleTimeAdmin : s.bubbleTimeUser]}>
              {formatTime(item.created_at)}
            </Text>
          </View>
        </TouchableOpacity>
      </View>
    </>
  );
};

export default function SupportTab() {
  const qc = useQueryClient();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [reply, setReply] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortType>('recent');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const flatListRef = useRef<FlatList>(null);

  // عارض الصورة
  const [viewerImage, setViewerImage] = useState<string | null>(null);
  const [viewerSize, setViewerSize] = useState<{ w: number; h: number } | null>(null);
  const [savingImage, setSavingImage] = useState(false);

  const prevUnreadCount = useRef<number>(0);

  const { data: conversations = [], isLoading, refetch } = useQuery({
    queryKey: ['admin-support'],
    queryFn: async () => {
      const { data } = await api.get('/api/admin/support');
      return data;
    },
    refetchInterval: 5000,
  });

  const convList = conversations as any[];

  useEffect(() => {
    if (!convList.length) return;
    const totalUnread = convList.reduce((sum: number, c: any) => sum + (c.unread || 0), 0);
    if (totalUnread > prevUnreadCount.current) {
      const newMessagesCount = totalUnread - prevUnreadCount.current;
      toast.info(`📩 لديك ${newMessagesCount} رسالة جديدة من التجار`);
    }
    prevUnreadCount.current = totalUnread;
  }, [convList]);

  useEffect(() => {
    if (selectedUser && flatListRef.current) {
      setTimeout(() => {
        flatListRef.current?.scrollToOffset({ offset: 0, animated: true });
      }, 200);
    }
  }, [selectedUser]);

  // حساب حجم الصورة الفعلي داخل الشاشة حتى يكون الضغط "خارج الصورة" دقيقاً
  useEffect(() => {
    if (!viewerImage) {
      setViewerSize(null);
      return;
    }
    const maxW = screenW;
    const maxH = screenH * 0.8;
    Image.getSize(
      viewerImage,
      (w, h) => {
        if (!w || !h) {
          setViewerSize({ w: maxW, h: maxW });
          return;
        }
        const ratio = Math.min(maxW / w, maxH / h);
        setViewerSize({ w: w * ratio, h: h * ratio });
      },
      () => setViewerSize({ w: maxW, h: maxW }),
    );
  }, [viewerImage, screenW, screenH]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  const sendReply = useMutation({
    mutationFn: async ({ userId, message, imageUrl }: { userId: number; message: string; imageUrl?: string }) => {
      await api.post(`/api/admin/support/${userId}`, { message, imageUrl });
    },
    onSuccess: () => {
      setReply('');
      qc.invalidateQueries({ queryKey: ['admin-support'] });
      setTimeout(() => flatListRef.current?.scrollToOffset({ offset: 0, animated: true }), 100);
    },
    onError: () => toast.error('فشل إرسال الرد'),
  });

  const blockMutation = useMutation({
    mutationFn: async ({ userId, block }: { userId: number; block: boolean }) => {
      await api.post(`/api/admin/support/${userId}/block`, { block });
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['admin-support'] });
      if (selectedUser && selectedUser.userId === vars.userId) {
        setSelectedUser((prev: any) => ({ ...prev, isBlocked: vars.block }));
      }
      toast.success(vars.block ? 'تم حظر المستخدم' : 'تم فك الحظر عن المستخدم');
    },
    onError: () => toast.error('فشل تحديث حالة الحظر'),
  });

  useEffect(() => {
    if (!selectedUser) return;
    const updated = convList.find((c: any) => c.userId === selectedUser.userId);
    if (updated && updated.messages?.length !== selectedUser.messages?.length) {
      setSelectedUser(updated);
    }
  }, [convList, selectedUser]);

  const markAsRead = async (userId: number) => {
    qc.setQueryData(['admin-support'], (old: any) => {
      if (!Array.isArray(old)) return old;
      return old.map((c: any) => c.userId === userId ? { ...c, unread: 0 } : c);
    });
    try {
      await api.post(`/api/admin/support/${userId}/read`);
    } catch { }
  };

  const handleSend = () => {
    if (!reply.trim() || !selectedUser) return;
    sendReply.mutate({ userId: selectedUser.userId, message: reply.trim() });
  };

  const selectedUserRef = useRef<any>(null);
  selectedUserRef.current = selectedUser;

  const handlePickImage = async () => {
    const currentUser = selectedUserRef.current;
    if (!currentUser) return;
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('تنبيه', 'يرجى السماح بالوصول إلى الصور');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.5,
      base64: true,
    });
    if (result.canceled || !result.assets[0]?.base64) return;
    setUploadingImage(true);
    try {
      const base64Data = result.assets[0].base64!;
      const imageBase64 = `data:image/jpeg;base64,${base64Data}`;
      const { data } = await api.post('/api/support/upload-image', { imageBase64 });
      if (data?.url) {
        sendReply.mutate({ userId: currentUser.userId, message: '', imageUrl: data.url });
      } else {
        Alert.alert('خطأ', 'لم يتم الحصول على رابط الصورة');
      }
    } catch (e: any) {
      Alert.alert('خطأ', e?.response?.data?.message || 'فشل رفع الصورة');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleLongPress = (msg: string) => {
    Clipboard.setString(msg);
    Alert.alert('', 'تم نسخ الرسالة');
  };

  // تحميل الصورة إلى معرض الجهاز
  const handleSaveImage = async () => {
    if (!viewerImage || savingImage) return;
    setSavingImage(true);
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true);
      if (!perm.granted) {
        Alert.alert('تنبيه', 'يرجى السماح بالوصول إلى المعرض لحفظ الصورة');
        return;
      }

      let localUri: string;

      if (viewerImage.startsWith('data:')) {
        // صورة base64
        const base64 = viewerImage.split(',')[1] || '';
        localUri = `${FileSystem.cacheDirectory}support_${Date.now()}.jpg`;
        await FileSystem.writeAsStringAsync(localUri, base64, {
          encoding: FileSystem.EncodingType.Base64,
        });
      } else {
        // رابط عادي
        const cleanUrl = viewerImage.split('?')[0];
        const match = cleanUrl.match(/\.(jpg|jpeg|png|webp|gif)$/i);
        const ext = match ? match[1].toLowerCase() : 'jpg';
        const target = `${FileSystem.cacheDirectory}support_${Date.now()}.${ext}`;
        const res = await FileSystem.downloadAsync(viewerImage, target);
        if (res.status && res.status !== 200) throw new Error('download failed');
        localUri = res.uri;
      }

      await MediaLibrary.saveToLibraryAsync(localUri);
      toast.success('تم حفظ الصورة في المعرض');
    } catch {
      toast.error('فشل حفظ الصورة');
    } finally {
      setSavingImage(false);
    }
  };

  const confirmBlock = (user: any) => {
    const isBlocked = user.isBlocked;
    Alert.alert(
      isBlocked ? 'فك الحظر' : 'حظر المستخدم',
      isBlocked ? `هل تريد فك حظر ${user.storeName}؟` : `هل تريد حظر ${user.storeName}؟`,
      [
        { text: 'إلغاء', style: 'cancel' },
        {
          text: isBlocked ? 'فك الحظر' : 'حظر',
          style: 'destructive',
          onPress: () => blockMutation.mutate({ userId: user.userId, block: !isBlocked }),
        },
      ]
    );
  };

  const filtered = useMemo(() => {
    return [...convList]
      .filter(c => !search || c.storeName?.includes(search) || c.phone?.includes(search))
      .sort((a, b) => {
        if (sort === 'unread') return b.unread - a.unread;
        if (sort === 'most') return (b.messages?.length || 0) - (a.messages?.length || 0);
        const getTime = (conv: any) => {
          const msgs = conv.messages || [];
          if (msgs.length > 0) {
            return new Date(msgs[msgs.length - 1].created_at).getTime();
          }
          return 0;
        };
        return getTime(b) - getTime(a);
      });
  }, [convList, search, sort]);

  const msgs = selectedUser ? [...(selectedUser.messages || [])].reverse() : [];

  return (
    <SafeAreaView style={s.container} edges={['bottom']}>
      {/* شريط البحث */}
      <View style={s.searchBox}>
        <Ionicons name="search-outline" size={18} color="#9ca3af" />
        <TextInput
          style={s.searchInput}
          value={search}
          onChangeText={setSearch}
          placeholder="بحث عن تاجر..."
          placeholderTextColor="#9ca3af"
          textAlign="right"
        />
        {search ? (
          <TouchableOpacity onPress={() => setSearch('')}>
            <Ionicons name="close-circle" size={17} color="#9ca3af" />
          </TouchableOpacity>
        ) : null}
      </View>

      {/* أزرار الترتيب */}
      <View style={s.sortRow}>
        {([['recent', 'الأحدث'], ['unread', 'غير مقروء'], ['most', 'الأكثر']] as [SortType, string][]).map(([key, label]) => (
          <TouchableOpacity
            key={key}
            style={[s.sortBtn, sort === key && s.sortBtnActive]}
            onPress={() => setSort(key as SortType)}>
            <Text style={[s.sortText, sort === key && s.sortTextActive]}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {isLoading ? (
        <View style={s.center}>
          <ActivityIndicator color={PRIMARY} />
        </View>
      ) : filtered.length === 0 ? (
        <View style={s.center}>
          <Ionicons name="chatbubbles-outline" size={48} color="#d1d5db" />
          <Text style={s.emptyText}>لا توجد محادثات</Text>
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item: any) => String(item.userId)}
          contentContainerStyle={s.listContent}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={PRIMARY} />
          }
          renderItem={({ item }: any) => {
            const msgs = item.messages || [];
            const last = msgs[msgs.length - 1];
            return (
              <TouchableOpacity
                style={s.convCard}
                onPress={() => {
                  setSelectedUser(item);
                  if (item.unread > 0) markAsRead(item.userId);
                }}>
                <View style={s.convAvatar}>
                  <Text style={s.convAvatarText}>{item.storeName?.charAt(0) || 'ت'}</Text>
                  {item.unread > 0 && (
                    <View style={s.unreadBadge}>
                      <Text style={s.unreadText}>{item.unread > 99 ? '99+' : item.unread}</Text>
                    </View>
                  )}
                </View>
                <View style={s.convInfo}>
                  <View style={s.convTop}>
                    <Text style={s.convTime}>{last ? formatTime(last.created_at) : ''}</Text>
                    <Text style={s.convName}>{item.storeName}</Text>
                  </View>
                  {last ? (
                    <Text style={[s.convLastMsg, item.unread > 0 && s.convLastMsgBold]} numberOfLines={1}>
                      {last.from_admin ? '↩ ' : ''}{last.image_url ? '📷 صورة' : last.message}
                    </Text>
                  ) : (
                    <Text style={s.convPhone}>{item.phone}</Text>
                  )}
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      {/* ✅ استخدام Modal لعزل المحادثة تماماً وجعل الهيدر ثابتاً */}
      <Modal
        visible={!!selectedUser}
        animationType="slide"
        onRequestClose={() => setSelectedUser(null)}
      >
        <SafeAreaView style={s.modalContainer} edges={['top', 'bottom']}>
          {/* هيدر المحادثة - سيكون ثابتاً الآن */}
          <View style={s.chatHeader}>
            <TouchableOpacity style={s.backBtn} onPress={() => setSelectedUser(null)}>
              <Ionicons name="chevron-back" size={22} color="#111827" />
            </TouchableOpacity>
            <View style={s.chatHeaderInfo}>
              <Text style={s.chatHeaderName}>{selectedUser?.storeName}</Text>
              <Text style={s.chatHeaderPhone}>{selectedUser?.phone}</Text>
            </View>
            <TouchableOpacity
              style={[s.blockBtn, selectedUser?.isBlocked && s.unblockBtn]}
              onPress={() => confirmBlock(selectedUser)}>
              <Ionicons
                name={selectedUser?.isBlocked ? 'lock-open-outline' : 'ban-outline'}
                size={18}
                color={selectedUser?.isBlocked ? '#4ade80' : '#fca5a5'}
              />
            </TouchableOpacity>
          </View>

          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior="padding"
            keyboardVerticalOffset={0}
          >
            <FlatList
              ref={flatListRef}
              data={msgs}
              keyExtractor={(item: any) => String(item.id)}
              inverted
              contentContainerStyle={s.messagesList}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <View style={s.emptyChat}>
                  <Ionicons name="chatbubbles-outline" size={48} color="#d1d5db" />
                  <Text style={s.emptyText}>لا توجد رسائل</Text>
                </View>
              }
              renderItem={({ item, index }: any) => (
                <ChatBubble
                  item={item}
                  nextItem={msgs[index + 1]}
                  onLongPress={handleLongPress}
                  onImagePress={(url: string) => setViewerImage(url)}
                />
              )}
            />

            {/* شريط الإدخال */}
            <View style={s.inputRow}>
              <TouchableOpacity
                style={[s.sendBtn, (!reply.trim() || sendReply.isPending) && s.sendBtnOff]}
                onPress={handleSend}
                disabled={!reply.trim() || sendReply.isPending}>
                {sendReply.isPending ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Ionicons name="send" size={18} color="#fff" />
                )}
              </TouchableOpacity>

              <TextInput
                style={s.input}
                value={reply}
                onChangeText={setReply}
                placeholder="اكتب ردك..."
                placeholderTextColor="#9ca3af"
                textAlign="right"
                multiline
                maxLength={500}
              />

              <TouchableOpacity style={s.imageBtn} onPress={handlePickImage} disabled={uploadingImage}>
                {uploadingImage ? (
                  <ActivityIndicator color={PRIMARY} size="small" />
                ) : (
                  <Ionicons name="image-outline" size={22} color={PRIMARY} />
                )}
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>

          {/* ✅ عارض الصورة (داخل مودال المحادثة ليعمل على iOS أيضاً) */}
          <Modal
            visible={!!viewerImage}
            transparent
            animationType="fade"
            statusBarTranslucent
            onRequestClose={() => setViewerImage(null)}
          >
            <View style={s.viewerContainer}>
              {/* الخلفية: الضغط عليها يغلق العارض */}
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={() => setViewerImage(null)}
              />

              {/* الصورة: الضغط عليها لا يغلق */}
              <View style={s.viewerCenter} pointerEvents="box-none">
                {viewerSize ? (
                  <Pressable onPress={() => { }}>
                    <Image
                      source={{ uri: viewerImage || undefined }}
                      style={{ width: viewerSize.w, height: viewerSize.h }}
                      resizeMode="contain"
                    />
                  </Pressable>
                ) : (
                  <ActivityIndicator color="#fff" size="large" />
                )}
              </View>

              {/* أزرار الأعلى */}
              <SafeAreaView style={s.viewerTopBar} edges={['top']} pointerEvents="box-none">
                <View style={s.viewerTopRow} pointerEvents="box-none">
                  <TouchableOpacity
                    style={s.viewerBtn}
                    onPress={() => setViewerImage(null)}>
                    <Ionicons name="close" size={22} color="#fff" />
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={s.viewerBtn}
                    onPress={handleSaveImage}
                    disabled={savingImage}>
                    {savingImage ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <Ionicons name="download-outline" size={22} color="#fff" />
                    )}
                  </TouchableOpacity>
                </View>
              </SafeAreaView>
            </View>
          </Modal>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: BG },
  modalContainer: { flex: 1, backgroundColor: BG },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 60, gap: 12 },
  emptyText: { fontSize: 15, color: '#9ca3af' },
  listContent: { paddingBottom: 20 },

  // شريط البحث
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 14,
    marginTop: 12,
    marginBottom: 8,
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 44,
    borderWidth: 1.5,
    borderColor: '#e8edf2',
  },
  searchInput: { flex: 1, fontSize: 14, color: '#111827', textAlign: 'right' },

  // أزرار الترتيب
  sortRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    marginBottom: 10,
  },
  sortBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    backgroundColor: '#fff',
    borderWidth: 1.5,
    borderColor: '#e8edf2',
  },
  sortBtnActive: { backgroundColor: PRIMARY, borderColor: PRIMARY },
  sortText: { fontSize: 12, color: '#6b7280', fontWeight: '600' },
  sortTextActive: { color: '#fff' },

  // بطاقة المحادثة
  convCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e8edf2',
  },
  convAvatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: PRIMARY,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  convAvatarText: { fontSize: 20, fontWeight: 'bold', color: '#fff' },
  unreadBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#ef4444',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
    borderWidth: 2,
    borderColor: '#fff',
  },
  unreadText: { fontSize: 10, color: '#fff', fontWeight: 'bold' },
  convInfo: { flex: 1, gap: 3 },
  convTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  convName: { fontSize: 14, fontWeight: 'bold', color: '#111827' },
  convTime: { fontSize: 11, color: '#9ca3af' },
  convPhone: { fontSize: 12, color: '#9ca3af', textAlign: 'right' },
  convLastMsg: { fontSize: 13, color: '#6b7280', textAlign: 'right' },
  convLastMsgBold: { color: '#111827', fontWeight: '600' },

  // هيدر المحادثة
  chatHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e8edf2',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#f0f9fa',
    borderWidth: 1.5,
    borderColor: '#d4eef3',
    justifyContent: 'center',
    alignItems: 'center',
  },
  chatHeaderInfo: { flex: 1, alignItems: 'flex-end' },
  chatHeaderName: { fontSize: 15, fontWeight: 'bold', color: '#111827', textAlign: 'right' },
  chatHeaderPhone: { fontSize: 12, color: '#9ca3af', textAlign: 'right', marginTop: 2 },
  blockBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: PRIMARY + '12',
    justifyContent: 'center',
    alignItems: 'center',
  },
  unblockBtn: { backgroundColor: '#ecfdf5' },

  messagesList: { paddingHorizontal: 12, paddingVertical: 8 },
  emptyChat: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 60,
    gap: 12,
    transform: [{ scaleY: -1 }],
  },

  // فقاعات المحادثة
  messageRow: { flexDirection: 'row', marginBottom: 3, alignItems: 'flex-end', gap: 6 },
  messageRowAdmin: { justifyContent: 'flex-start' },
  messageRowUser: { justifyContent: 'flex-end' },

  userAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#9ca3af',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 2,
  },

  bubbleWrap: { maxWidth: '78%' },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, gap: 3 },
  bubbleAdmin: {
    backgroundColor: PRIMARY,
    borderBottomLeftRadius: 4,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  bubbleUser: {
    backgroundColor: '#ffffff',
    borderBottomRightRadius: 4,
    borderWidth: 1,
    borderColor: '#e8edf2',
  },

  messageImage: { width: 200, height: 200, borderRadius: 12, marginBottom: 4 },
  bubbleText: { fontSize: 15, lineHeight: 22 },
  bubbleTextAdmin: { color: '#ffffff', textAlign: 'left' },
  bubbleTextUser: { color: '#111827', textAlign: 'right' },

  bubbleTime: { fontSize: 10 },
  bubbleTimeAdmin: { color: 'rgba(255,255,255,0.7)', textAlign: 'left' },
  bubbleTimeUser: { color: '#9ca3af', textAlign: 'right' },

  dateDivider: { alignItems: 'center', marginVertical: 10 },
  dateDividerText: {
    fontSize: 11,
    color: '#6b7280',
    backgroundColor: '#f3f4f6',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 10,
    overflow: 'hidden',
  },

  // شريط الإدخال
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    paddingBottom: 12,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e8edf2',
  },
  input: {
    flex: 1,
    backgroundColor: '#f8fafc',
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 10,
    fontSize: 14,
    color: '#111827',
    maxHeight: 100,
    borderWidth: 1.5,
    borderColor: '#e8edf2',
    textAlign: 'right',
  },
  imageBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: PRIMARY + '12',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: PRIMARY,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendBtnOff: { backgroundColor: '#d1d5db' },

  // عارض الصورة
  viewerContainer: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
  },
  viewerCenter: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewerTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  viewerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  viewerBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.18)',
    justifyContent: 'center',
    alignItems: 'center',
  },
});