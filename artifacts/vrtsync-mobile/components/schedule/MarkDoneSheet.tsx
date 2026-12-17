import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Animated,
  TextInput,
  Image,
  Alert,
  Platform,
  Pressable,
  KeyboardAvoidingView,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import {
  addDays,
  formatShortDate,
  formatShortRange,
  formatWeekdayShortDate,
  getPickableDates,
  type ScheduleRowItem,
} from '@/lib/schedule/model';
import { CategoryTile } from './CategoryTile';

const MAX_PHOTOS = 6;

interface MarkDoneSheetProps {
  visible: boolean;
  item: ScheduleRowItem | null;
  today: string;
  isOnline: boolean;
  onClose: () => void;
  onSave: (payload: { completedOn: string; note: string; photoUris: string[] }) => Promise<void>;
}

type DateChoice = 'today' | 'yesterday' | 'earlier';

export default function MarkDoneSheet({
  visible,
  item,
  today,
  isOnline,
  onClose,
  onSave,
}: MarkDoneSheetProps) {
  const slideY = useRef(new Animated.Value(40)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  const [dateChoice, setDateChoice] = useState<DateChoice>('today');
  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [showDateGrid, setShowDateGrid] = useState(false);
  const [note, setNote] = useState('');
  const [photoUris, setPhotoUris] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible && item) {
      setDateChoice('today');
      setSelectedDate(today);
      setShowDateGrid(false);
      setNote('');
      setPhotoUris([]);
      setSaving(false);
      slideY.setValue(40);
      opacity.setValue(0);
      Animated.parallel([
        Animated.timing(slideY, { toValue: 0, duration: 280, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
      ]).start();
    }
  }, [visible, item?.window.id, today, slideY, opacity]);

  const yesterday = useMemo(() => addDays(today, -1), [today]);
  const windowStart = item?.window.startDate ?? today;
  const showYesterday = yesterday >= windowStart;

  const pickableDates = useMemo(
    () => getPickableDates(today, windowStart, 30),
    [today, windowStart],
  );

  if (!item) return null;

  const { service, window: win } = item;
  const photoRequired = service.photoRequired;
  const needsPhoto = photoRequired && photoUris.length === 0;

  const pickFromCamera = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera permission needed', 'Allow camera access in Settings to take a photo.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.75,
    });
    if (!result.canceled && result.assets[0]?.uri) {
      setPhotoUris(prev => [...prev, result.assets[0].uri].slice(0, MAX_PHOTOS));
    }
  };

  const pickFromLibrary = async () => {
    const remaining = MAX_PHOTOS - photoUris.length;
    if (remaining <= 0) return;
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Photo library permission needed', 'Allow photo library access in Settings.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: remaining,
      quality: 0.75,
    });
    if (!result.canceled && result.assets.length > 0) {
      const uris = result.assets.map(a => a.uri).filter(Boolean);
      setPhotoUris(prev => [...prev, ...uris].slice(0, MAX_PHOTOS));
    }
  };

  const handleAddPhoto = () => {
    if (Platform.OS === 'web') {
      void pickFromLibrary();
      return;
    }
    Alert.alert('Add photo', 'Choose a source', [
      { text: 'Take photo', onPress: () => void pickFromCamera() },
      { text: 'Choose from library', onPress: () => void pickFromLibrary() },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleRemovePhoto = (idx: number) => {
    setPhotoUris(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async () => {
    if (needsPhoto || saving) return;
    setSaving(true);
    try {
      await onSave({
        completedOn: selectedDate,
        note: note.trim(),
        photoUris,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.scrim} onPress={onClose}>
          <Animated.View
            style={[
              styles.sheet,
              { opacity, transform: [{ translateY: slideY }] },
            ]}
          >
            <Pressable style={styles.sheetInner} onPress={(e) => e.stopPropagation()}>
              <View style={styles.grab} />

              <View style={styles.header}>
                <CategoryTile category={service.category} />
                <View style={styles.headerText}>
                  <Text style={styles.headerTitle}>Mark done</Text>
                  <Text style={styles.headerSub} numberOfLines={1}>
                    {service.name} · {formatShortRange(win.startDate, win.endDate)}
                  </Text>
                </View>
              </View>

              <ScrollView
                style={styles.body}
                contentContainerStyle={styles.bodyContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <Text style={[styles.sectionLabel, { marginTop: 2 }]}>WHEN WAS IT DONE?</Text>
                <View style={styles.dateRow}>
                  <TouchableOpacity
                    style={[styles.dateCard, dateChoice === 'today' && styles.dateCardActive]}
                    onPress={() => {
                      setDateChoice('today');
                      setSelectedDate(today);
                      setShowDateGrid(false);
                    }}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityState={{ selected: dateChoice === 'today' }}
                    testID="mark-done-date-today"
                  >
                    <Text style={styles.dateCardTitle}>Today</Text>
                    <Text
                      style={[
                        styles.dateCardSub,
                        dateChoice === 'today' && styles.dateCardSubActive,
                      ]}
                    >
                      {formatWeekdayShortDate(today)}
                    </Text>
                  </TouchableOpacity>

                  {showYesterday && (
                    <TouchableOpacity
                      style={[styles.dateCard, dateChoice === 'yesterday' && styles.dateCardActive]}
                      onPress={() => {
                        setDateChoice('yesterday');
                        setSelectedDate(yesterday);
                        setShowDateGrid(false);
                      }}
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityState={{ selected: dateChoice === 'yesterday' }}
                      testID="mark-done-date-yesterday"
                    >
                      <Text style={styles.dateCardTitle}>Yesterday</Text>
                      <Text
                        style={[
                          styles.dateCardSub,
                          dateChoice === 'yesterday' && styles.dateCardSubActive,
                        ]}
                      >
                        {formatWeekdayShortDate(yesterday)}
                      </Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={[styles.dateCard, dateChoice === 'earlier' && styles.dateCardActive]}
                    onPress={() => {
                      setDateChoice('earlier');
                      setShowDateGrid(prev => !prev);
                    }}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityState={{ selected: dateChoice === 'earlier' }}
                    testID="mark-done-date-earlier"
                  >
                    <Text style={styles.dateCardTitle}>Earlier</Text>
                    <Text
                      style={[
                        styles.dateCardSub,
                        dateChoice === 'earlier' && styles.dateCardSubActive,
                      ]}
                    >
                      {dateChoice === 'earlier' && selectedDate !== today && selectedDate !== yesterday
                        ? formatShortDate(selectedDate)
                        : 'Pick a date'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {showDateGrid && (
                  <View style={styles.pickerGrid}>
                    {pickableDates.map(d => {
                      const active = selectedDate === d;
                      return (
                        <TouchableOpacity
                          key={d}
                          style={[styles.pickerChip, active && styles.pickerChipActive]}
                          onPress={() => {
                            setSelectedDate(d);
                            setShowDateGrid(false);
                          }}
                          activeOpacity={0.75}
                        >
                          <Text
                            style={[
                              styles.pickerChipText,
                              active && styles.pickerChipTextActive,
                            ]}
                          >
                            {formatShortDate(d)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}

                <Text style={styles.sectionLabel}>NOTE (OPTIONAL)</Text>
                <TextInput
                  style={styles.textarea}
                  value={note}
                  onChangeText={setNote}
                  placeholder="Anything the office or board should know"
                  placeholderTextColor="#9ca3af"
                  multiline
                  maxLength={1000}
                  textAlignVertical="top"
                  testID="mark-done-note"
                />

                <View style={styles.photoHeaderRow}>
                  <Text style={[styles.sectionLabel, { marginTop: 0, marginBottom: 0 }]}>
                    PHOTOS
                  </Text>
                  {photoRequired ? (
                    <View
                      style={[
                        styles.reqBadge,
                        photoUris.length > 0 && styles.reqBadgeOk,
                      ]}
                    >
                      {photoUris.length > 0 && (
                        <Ionicons name="checkmark" size={12} color="#047857" />
                      )}
                      <Text
                        style={[
                          styles.reqBadgeText,
                          photoUris.length > 0 && styles.reqBadgeTextOk,
                        ]}
                      >
                        {photoUris.length > 0 ? 'Added' : 'Required'}
                      </Text>
                    </View>
                  ) : (
                    <Text style={styles.optionalNote}>· optional, up to {MAX_PHOTOS}</Text>
                  )}
                </View>

                <View style={styles.photoGrid}>
                  {photoUris.map((uri, idx) => (
                    <View key={`${uri}-${idx}`} style={styles.photoSlot}>
                      <Image source={{ uri }} style={styles.photoThumb} />
                      <TouchableOpacity
                        style={styles.removePhotoBtn}
                        onPress={() => handleRemovePhoto(idx)}
                        accessibilityLabel="Remove photo"
                        accessibilityRole="button"
                      >
                        <Ionicons name="close" size={13} color="#fff" />
                      </TouchableOpacity>
                    </View>
                  ))}

                  {photoUris.length < MAX_PHOTOS && (
                    <TouchableOpacity
                      style={[
                        styles.addPhotoTile,
                        photoRequired && photoUris.length === 0 && styles.addPhotoTileReq,
                      ]}
                      onPress={handleAddPhoto}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="Add photo"
                      testID="mark-done-add-photo"
                    >
                      <Ionicons name="camera-outline" size={22} color="#1da393" />
                      <Text style={styles.addPhotoText}>
                        {photoUris.length > 0 ? 'Add' : 'Add photo'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                <Text style={styles.finePrint}>
                  {isOnline
                    ? 'Photos upload with the mark.'
                    : 'No signal: this mark and its photos are saved on the phone and sent when you are back online.'}
                </Text>
              </ScrollView>

              <View style={styles.footer}>
                <TouchableOpacity
                  activeOpacity={needsPhoto ? 1 : 0.85}
                  disabled={needsPhoto || saving}
                  onPress={handleSave}
                  style={styles.primaryBtnWrap}
                  testID="mark-done-save"
                >
                  {needsPhoto ? (
                    <View style={styles.disabledBtn}>
                      <Ionicons name="checkmark" size={20} color="#94a0b2" />
                      <Text style={styles.disabledBtnText}>Add a photo to continue</Text>
                    </View>
                  ) : (
                    <LinearGradient
                      colors={['#25C1AC', '#1da393']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.primaryBtn}
                    >
                      <Ionicons name="checkmark" size={20} color="#fff" />
                      <Text style={styles.primaryBtnText}>
                        {saving ? 'Saving...' : 'Mark done'}
                      </Text>
                    </LinearGradient>
                  )}
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={onClose}
                  activeOpacity={0.7}
                  testID="mark-done-cancel"
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Animated.View>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: 'rgba(8,20,36,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    maxHeight: '90%',
    shadowColor: '#081424',
    shadowOffset: { width: 0, height: -10 },
    shadowOpacity: 0.18,
    shadowRadius: 24,
    elevation: 16,
  },
  sheetInner: {
    maxHeight: '100%',
  },
  grab: {
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#d5dbe3',
    alignSelf: 'center',
    marginTop: 9,
    marginBottom: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#e8ecf2',
  },
  headerText: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: '#0C1D31',
    letterSpacing: -0.3,
  },
  headerSub: {
    fontSize: 13,
    color: '#7a869a',
    marginTop: 2,
  },
  body: {
    flexGrow: 0,
  },
  bodyContent: {
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: '#7a869a',
    marginTop: 18,
    marginBottom: 8,
  },
  dateRow: {
    flexDirection: 'row',
    gap: 8,
  },
  dateCard: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: '#e8ecf2',
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 58,
  },
  dateCardActive: {
    borderColor: '#25C1AC',
    backgroundColor: '#effbf9',
  },
  dateCardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0C1D31',
  },
  dateCardSub: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#7a869a',
    marginTop: 2,
  },
  dateCardSubActive: {
    color: '#0f766e',
  },
  pickerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
    backgroundColor: '#f7f9fb',
    borderRadius: 14,
    padding: 10,
  },
  pickerChip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    minWidth: 66,
    alignItems: 'center',
  },
  pickerChipActive: {
    backgroundColor: '#25C1AC',
    borderColor: '#25C1AC',
  },
  pickerChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#0C1D31',
    fontVariant: ['tabular-nums'],
  },
  pickerChipTextActive: {
    color: '#fff',
  },
  textarea: {
    borderWidth: 1.5,
    borderColor: '#e8ecf2',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#0C1D31',
    backgroundColor: '#fbfcfd',
    minHeight: 76,
  },
  photoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 18,
    marginBottom: 8,
  },
  reqBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#eef4ff',
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  reqBadgeOk: {
    backgroundColor: '#dcfce9',
  },
  reqBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#2d4fb3',
  },
  reqBadgeTextOk: {
    color: '#047857',
  },
  optionalNote: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#7a869a',
  },
  photoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  photoSlot: {
    width: '23%',
    aspectRatio: 1,
    position: 'relative',
  },
  photoThumb: {
    width: '100%',
    height: '100%',
    borderRadius: 14,
    backgroundColor: '#f0f2f5',
  },
  removePhotoBtn: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#0C1D31',
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPhotoTile: {
    width: '23%',
    aspectRatio: 1,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#b8c4d2',
    backgroundColor: '#f7f9fb',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  addPhotoTileReq: {
    borderColor: '#93b4f5',
    backgroundColor: '#f2f6ff',
  },
  addPhotoText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#41506a',
  },
  finePrint: {
    fontSize: 12.5,
    color: '#7a869a',
    marginTop: 10,
    lineHeight: 18,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28,
    borderTopWidth: 1,
    borderTopColor: '#e8ecf2',
    gap: 6,
  },
  primaryBtnWrap: {
    borderRadius: 15,
    overflow: 'hidden',
  },
  primaryBtn: {
    minHeight: 52,
    borderRadius: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  disabledBtn: {
    minHeight: 52,
    borderRadius: 15,
    backgroundColor: '#dfe5ec',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  disabledBtnText: {
    color: '#94a0b2',
    fontSize: 16,
    fontWeight: '700',
  },
  cancelBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    color: '#41506a',
    fontSize: 15,
    fontWeight: '600',
  },
});
