import { useEffect, useState } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet, Linking, TextInput,
  ActivityIndicator, RefreshControl, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { mobileApi } from '../../../lib/api';
import { useAuth } from '../../../context/AuthContext';
import { canAssignLeads, isAdmin } from '../../../lib/access';
import { runOfflineAction } from '../../../lib/offlineQueue';
import { formatDate, isOverdue, leadSubtitle } from '../../../lib/format';
import { formatReminderDateTime, reminderStatus, activeReminderDueAt } from '@spacehaat/utils';
import LeadReminderPanel from '../../../components/leads/LeadReminderPanel';
import CmbReminderModal from '../../../components/leads/CmbReminderModal';
import AssigneePicker from '../../../components/leads/AssigneePicker';
import { STAGES, STAGE_LABEL } from '../../../constants/leads';
import { DEFAULT_LEAD_SPACE_TYPE, LEAD_SPACE_TYPES, spaceTypeLabel } from '../../../constants/spaceTypes';
import StageBadge from '../../../components/ui/StageBadge';
import LoadingScreen from '../../../components/ui/LoadingScreen';
import ConfirmDialog from '../../../components/ui/ConfirmDialog';
import { colors } from '../../../constants/theme';
import { leadFollowUpWhatsAppMessage, openWhatsApp } from '../../../lib/whatsapp';
import LeadRegisterEmailModal from '../../../components/leads/LeadRegisterEmailModal';
import { initials } from '@spacehaat/utils';

export default function LeadDetailScreen() {
  const { id } = useLocalSearchParams();
  const leadId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();
  const admin = isAdmin(user);
  const canAssign = canAssignLeads(user);
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const [noteText, setNoteText] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [cmbModalOpen, setCmbModalOpen] = useState(false);
  const [registerEmailOpen, setRegisterEmailOpen] = useState(false);
  const [assigneeOptions, setAssigneeOptions] = useState([]);
  const [suggestedAssigneeId, setSuggestedAssigneeId] = useState('');
  const [loadingAssignees, setLoadingAssignees] = useState(false);
  const [savingAssignee, setSavingAssignee] = useState(false);
  const [savingSpaceType, setSavingSpaceType] = useState(false);

  const { data: lead, isLoading, refetch, isRefetching, error } = useQuery({
    queryKey: ['lead', leadId],
    queryFn: () => mobileApi.getLead(leadId),
    enabled: Boolean(leadId),
  });

  // Whether this lead was already turned into a customer.
  const { data: customerLink } = useQuery({
    queryKey: ['lead-customer', leadId],
    queryFn: () => mobileApi.getCustomerDraftFromLead(leadId),
    enabled: Boolean(leadId),
    staleTime: 30_000,
  });
  const linkedCustomerId = customerLink?.existingCustomerId || null;

  // Other enquiries submitted with the same phone number.
  const { data: thread = [] } = useQuery({
    queryKey: ['lead-thread', leadId],
    queryFn: () => mobileApi.getLeadThread(leadId),
    enabled: Boolean(leadId),
  });

  const deleteMutation = useMutation({
    mutationFn: () => mobileApi.deleteLead(leadId),
    onSuccess: () => {
      setConfirmDeleteOpen(false);
      queryClient.removeQueries({ queryKey: ['lead', leadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['lead-thread'] });
      router.back();
    },
    onError: (err) => Alert.alert('Delete failed', err.message || 'Could not delete lead'),
  });

  const stageMutation = useMutation({
    mutationFn: async ({ stage, reminder }) => {
      const result = await runOfflineAction({ type: 'UPDATE_LEAD_STAGE', leadId, stage });
      if (result?.queued) return { ...lead, stage, _offlineQueued: true };
      let updated = result;
      if (reminder?.dueAt) {
        updated = await mobileApi.setLeadReminder(leadId, reminder);
      }
      return updated;
    },
    onSuccess: (updated) => {
      if (updated._offlineQueued) {
        Alert.alert('Saved offline', 'Stage change will sync when you reconnect.');
      }
      queryClient.setQueryData(['lead', leadId], updated);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['lead-thread'] });
      setCmbModalOpen(false);
    },
    onError: (err) => Alert.alert('Update failed', err.message),
  });

  const applyStage = (stage, reminder, { force = false } = {}) => {
    if (stage === 'cmb' && !reminder && !force) {
      setCmbModalOpen(true);
      return;
    }
    stageMutation.mutate({ stage, reminder });
  };

  const noteMutation = useMutation({
    mutationFn: async (text) => {
      const result = await runOfflineAction({ type: 'ADD_LEAD_NOTE', leadId, text });
      if (result?.queued) {
        return {
          ...lead,
          notes: [...(lead.notes || []), { text, who: 'You (offline)', at: new Date().toISOString() }],
          _offlineQueued: true,
        };
      }
      return result;
    },
    onSuccess: (updated) => {
      if (updated._offlineQueued) {
        Alert.alert('Saved offline', 'Note will sync when you reconnect.');
      }
      queryClient.setQueryData(['lead', leadId], updated);
      setNoteText('');
    },
    onError: (err) => Alert.alert('Could not add note', err.message),
  });

  const reminderMutation = useMutation({
    mutationFn: async ({ dueAt, note }) => mobileApi.setLeadReminder(leadId, { dueAt, note }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['lead', leadId], updated);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['lead-thread'] });
      Alert.alert('Reminder set', 'The assignee will get a push notification at the scheduled time.');
    },
    onError: (err) => Alert.alert('Could not set reminder', err.message || 'Try again'),
  });

  useEffect(() => {
    if (!canAssign || !lead) return;
    let cancelled = false;
    setLoadingAssignees(true);
    mobileApi.listLeadAssignees(lead.city || '', lead.spaceType || DEFAULT_LEAD_SPACE_TYPE)
      .then((data) => {
        if (cancelled) return;
        setAssigneeOptions(data.items || []);
        setSuggestedAssigneeId(data.suggestedId || '');
      })
      .catch(() => {
        if (!cancelled) setAssigneeOptions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingAssignees(false);
      });
    return () => { cancelled = true; };
  }, [canAssign, !!lead, lead?.city, lead?.spaceType]);

  const updateSpaceType = async (spaceType) => {
    if (savingSpaceType || !spaceType) return;
    if ((lead.spaceType || DEFAULT_LEAD_SPACE_TYPE) === spaceType) return;
    setSavingSpaceType(true);
    try {
      const updated = await mobileApi.updateLead(leadId, { spaceType });
      queryClient.setQueryData(['lead', leadId], updated);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['lead-thread'] });
    } catch (err) {
      Alert.alert('Could not update space type', err.message || 'Try again');
    } finally {
      setSavingSpaceType(false);
    }
  };

  const updateAssignee = async (assigneeId) => {
    if (!canAssign || savingAssignee) return;
    if ((lead.assigneeId || '') === (assigneeId || '')) return;
    setSavingAssignee(true);
    try {
      const updated = await mobileApi.updateLead(leadId, { assigneeId: assigneeId || null });
      queryClient.setQueryData(['lead', leadId], updated);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['lead-thread'] });
    } catch (err) {
      Alert.alert('Could not update assignee', err.message || 'Try again');
    } finally {
      setSavingAssignee(false);
    }
  };

  if (isLoading) return <LoadingScreen label="Loading lead…" />;
  if (error || !lead) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>{error?.message || 'Lead not found'}</Text>
      </View>
    );
  }

  const openMail = () => {
    if (lead.email) Linking.openURL(`mailto:${lead.email}`);
  };

  const openPhone = () => {
    if (lead.contact) Linking.openURL(`tel:${lead.contact.replace(/\s/g, '')}`);
  };

  const openWhatsAppChat = () => {
    openWhatsApp(
      lead.contact,
      leadFollowUpWhatsAppMessage({
        clientName: lead.name || lead.company,
        memberName: user?.name,
        spaceType: lead.spaceType,
      }),
    );
  };

  const submitNote = () => {
    const text = noteText.trim();
    if (!text || noteMutation.isPending) return;
    noteMutation.mutate(text);
  };

  const reminderDueAt = activeReminderDueAt(lead);

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={colors.brand} />}
      >
        <View style={styles.hero}>
          <View style={styles.avatar}><Text style={styles.avatarText}>{initials(lead.name || lead.company)}</Text></View>
          <View style={styles.heroBody}>
            <Text style={styles.title}>{lead.name || lead.company || 'Lead'}</Text>
            {lead.company && lead.name ? <Text style={styles.company}>{lead.company}</Text> : null}
            {leadSubtitle(lead) ? <Text style={styles.sub}>{leadSubtitle(lead)}</Text> : null}
          </View>
          {admin ? (
            <Pressable
              style={styles.deleteIconBtn}
              onPress={() => setConfirmDeleteOpen(true)}
              disabled={deleteMutation.isPending}
            >
              <Ionicons name="trash-outline" size={20} color={colors.danger} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.badges}>
          <StageBadge stage={lead.stage} />
          <Text style={styles.date}><Ionicons name="calendar-outline" size={13} color={colors.muted} /> {formatDate(lead.leadDate)}</Text>
        </View>

        {thread.length > 1 ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Enquiries from this number ({thread.length})</Text>
            {thread.map((item) => {
              const current = item.id === leadId;
              return (
                <Pressable
                  key={item.id}
                  style={[styles.threadRow, current && styles.threadRowOn]}
                  onPress={() => { if (!current) router.push(`/(tabs)/leads/${item.id}`); }}
                  disabled={current}
                >
                  <View style={styles.threadBody}>
                    <Text style={styles.threadDate}>
                      {formatDate(item.leadDate)}{current ? '  ·  Viewing' : ''}
                    </Text>
                    {leadSubtitle(item) ? <Text style={styles.threadSub}>{leadSubtitle(item)}</Text> : null}
                    {item.assigneeName ? <Text style={styles.threadSub}>{item.assigneeName}</Text> : null}
                  </View>
                  <StageBadge stage={item.stage} compact />
                  {current ? null : <Ionicons name="chevron-forward" size={16} color={colors.faint} />}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Assigned to</Text>
          {canAssign ? (
            <>
              <AssigneePicker
                options={assigneeOptions}
                value={lead.assigneeId || ''}
                suggestedId={suggestedAssigneeId}
                loading={loadingAssignees || savingAssignee}
                onChange={updateAssignee}
                label="Owner"
              />
            </>
          ) : (
            <Text style={styles.assigneeName}>{lead.assigneeName || '—'}</Text>
          )}
        </View>

        <View style={styles.kpis}>
          <View style={styles.kpi}><Text style={styles.kpiN}>{lead.listingIds?.length || 0}</Text><Text style={styles.kpiL}>Shortlisted</Text></View>
          <View style={styles.kpi}><Text style={styles.kpiN}>{lead.proposalIds?.length || 0}</Text><Text style={styles.kpiL}>Proposals</Text></View>
          <View style={[styles.kpi, isOverdue(reminderDueAt) && styles.kpiOverdue]}>
            <Text style={[styles.kpiN, isOverdue(reminderDueAt) && styles.kpiNOverdue]}>{formatReminderDateTime(reminderDueAt)}</Text>
            <Text style={styles.kpiL}>{reminderStatus(reminderDueAt).label}</Text>
          </View>
        </View>

        <LeadReminderPanel
          dueAt={reminderDueAt}
          saving={reminderMutation.isPending}
          onSave={(payload) => reminderMutation.mutateAsync(payload)}
        />

        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Pipeline</Text>
          <Text style={styles.panelHint}>Tap a stage to update</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.stageRow}
            keyboardShouldPersistTaps="handled"
          >
            {STAGES.filter(([v]) => v).map(([value, label]) => {
              const active = lead.stage === value;
              return (
                <Pressable
                  key={value}
                  style={[styles.stagePill, active && styles.stagePillOn]}
                  onPress={() => applyStage(value)}
                  disabled={stageMutation.isPending}
                  hitSlop={4}
                >
                  {stageMutation.isPending && active ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={[styles.stagePillText, active && styles.stagePillTextOn]}>
                      {STAGE_LABEL[value] || label}
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Contact</Text>
          {lead.email ? (
            <Pressable style={styles.contactRow} onPress={openMail}>
              <Ionicons name="mail-outline" size={18} color={colors.brand} />
              <View style={styles.contactBody}>
                <Text style={styles.contactLab}>Email</Text>
                <Text style={styles.contactVal}>{lead.email}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.faint} />
            </Pressable>
          ) : null}
        {lead.contact ? (
          <Pressable style={styles.contactRow} onPress={openPhone}>
            <Ionicons name="call-outline" size={18} color={colors.brand} />
            <View style={styles.contactBody}>
              <Text style={styles.contactLab}>Phone</Text>
              <Text style={styles.contactVal}>{lead.contact}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.faint} />
          </Pressable>
        ) : null}
        {lead.contact ? (
          <Pressable style={[styles.contactRow, styles.waRow]} onPress={openWhatsAppChat}>
            <Ionicons name="logo-whatsapp" size={18} color="#25D366" />
            <View style={styles.contactBody}>
              <Text style={styles.contactLab}>WhatsApp</Text>
              <Text style={styles.contactVal}>Send follow-up message</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.faint} />
          </Pressable>
        ) : null}
          <Pressable style={styles.contactRow} onPress={() => setRegisterEmailOpen(true)}>
            <Ionicons name="document-text-outline" size={18} color={colors.brand} />
            <View style={styles.contactBody}>
              <Text style={styles.contactLab}>Operator</Text>
              <Text style={styles.contactVal}>Register lead by email</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.faint} />
          </Pressable>
          <Pressable
            style={styles.contactRow}
            onPress={() =>
              router.push(linkedCustomerId ? `/(tabs)/leads/customers/${linkedCustomerId}` : `/(tabs)/leads/customers/new?leadId=${leadId}`)
            }
          >
            <Ionicons name="ribbon-outline" size={18} color={colors.brand} />
            <View style={styles.contactBody}>
              <Text style={styles.contactLab}>Customer</Text>
              <Text style={styles.contactVal}>{linkedCustomerId ? 'View customer' : 'Deal closed? Create customer'}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.faint} />
          </Pressable>
          {!lead.email && !lead.contact ? <Text style={styles.muted}>No client contact details</Text> : null}
        </View>

        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Space type</Text>
          <View style={styles.spaceTypeRow}>
            {LEAD_SPACE_TYPES.map((t) => {
              const on = (lead.spaceType || DEFAULT_LEAD_SPACE_TYPE) === t.value;
              return (
                <Pressable
                  key={t.value}
                  style={[styles.stagePill, on && styles.stagePillOn, savingSpaceType && styles.noteBtnOff]}
                  disabled={savingSpaceType}
                  onPress={() => updateSpaceType(t.value)}
                >
                  <Text style={[styles.stagePillText, on && styles.stagePillTextOn]}>
                    {t.value} · {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {(lead.city || lead.seats || lead.seatRange || lead.interestedIn?.length) ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Requirement</Text>
            <Text style={styles.reqLine}>🏢 {spaceTypeLabel(lead.spaceType)}</Text>
            {lead.interestedIn?.map((t) => <Text key={t} style={styles.reqLine}>• {t}</Text>)}
            {lead.city ? <Text style={styles.reqLine}>📍 {lead.city}{lead.microlocation ? ` · ${lead.microlocation}` : ''}</Text> : null}
            {lead.seatRange ? <Text style={styles.reqLine}>{lead.seatRange} seats</Text> : (lead.seats ? <Text style={styles.reqLine}>{lead.seats} seats</Text> : null)}
          </View>
        ) : null}

        {lead.rawEnquiry ? (
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Original enquiry</Text>
            <Text style={styles.enquiry}>{lead.rawEnquiry}</Text>
          </View>
        ) : null}

        <View style={styles.panel}>
          <Text style={styles.panelTitle}>Notes</Text>
          {(lead.notes || []).length ? (lead.notes || []).map((n, i) => (
            <View key={`${n.at}-${i}`} style={styles.note}>
              <Text style={styles.noteMeta}>{n.who} · {formatDate(n.at)}</Text>
              <Text style={styles.noteText}>{n.text}</Text>
            </View>
          )) : <Text style={styles.muted}>No notes yet — add a follow-up below.</Text>}
        </View>
      </ScrollView>

      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <TextInput
          style={styles.noteInput}
          placeholder="Add a follow-up note…"
          placeholderTextColor={colors.faint}
          value={noteText}
          onChangeText={setNoteText}
          multiline
          maxLength={2000}
          textAlignVertical="top"
          returnKeyType="default"
          blurOnSubmit={false}
        />
        <Pressable
          style={[styles.noteBtn, (!noteText.trim() || noteMutation.isPending) && styles.noteBtnOff]}
          disabled={!noteText.trim() || noteMutation.isPending}
          onPress={submitNote}
        >
          {noteMutation.isPending ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <>
              <Ionicons name="add-circle-outline" size={18} color="#fff" />
              <Text style={styles.noteBtnText}>Add note</Text>
            </>
          )}
        </Pressable>
      </View>

      <ConfirmDialog
        visible={confirmDeleteOpen}
        title="Delete lead"
        message={`Delete “${lead.name || lead.company || 'this lead'}”? This cannot be undone.`}
        confirmLabel="Delete"
        busy={deleteMutation.isPending}
        onCancel={() => { if (!deleteMutation.isPending) setConfirmDeleteOpen(false); }}
        onConfirm={() => deleteMutation.mutate()}
      />

      <CmbReminderModal
        visible={cmbModalOpen}
        saving={stageMutation.isPending}
        onClose={() => { if (!stageMutation.isPending) setCmbModalOpen(false); }}
        onSkip={() => applyStage('cmb', null, { force: true })}
        onSave={(reminder) => stageMutation.mutate({ stage: 'cmb', reminder })}
      />

      <LeadRegisterEmailModal
        visible={registerEmailOpen}
        onClose={() => setRegisterEmailOpen(false)}
        lead={lead}
        memberName={user?.name}
        memberPhone={user?.phone}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface2 },
  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  error: { color: colors.danger },
  hero: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  avatar: {
    width: 52, height: 52, borderRadius: 16, backgroundColor: colors.brandSoft,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { color: colors.brand, fontWeight: '800', fontSize: 17 },
  heroBody: { flex: 1 },
  deleteIconBtn: {
    width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#fbe9e9', borderWidth: 1, borderColor: '#f5c4c4',
  },
  title: { fontSize: 22, fontWeight: '800', color: colors.ink },
  company: { fontSize: 14, fontWeight: '600', color: colors.muted, marginTop: 2 },
  sub: { fontSize: 13, color: colors.muted, marginTop: 4 },
  badges: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  date: { fontSize: 12, color: colors.muted },
  kpis: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  kpi: {
    flex: 1, backgroundColor: colors.surface, borderRadius: 12, padding: 12,
    borderWidth: 1, borderColor: colors.border,
  },
  kpiOverdue: { borderColor: '#f5c4c4', backgroundColor: '#fbe9e9' },
  kpiN: { fontSize: 15, fontWeight: '800', color: colors.ink },
  kpiNOverdue: { color: colors.danger },
  kpiL: { fontSize: 11, color: colors.muted, marginTop: 4 },
  panel: {
    backgroundColor: colors.surface, borderRadius: 14, padding: 14,
    borderWidth: 1, borderColor: colors.border, marginBottom: 12,
  },
  panelTitle: {
    fontSize: 11, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase',
    color: colors.faint, marginBottom: 4,
  },
  panelHint: { fontSize: 12, color: colors.muted, marginBottom: 10 },
  threadRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, marginTop: 8,
    backgroundColor: colors.surface2, borderRadius: 10, borderWidth: 1, borderColor: colors.surface2,
  },
  threadRowOn: { backgroundColor: colors.brandSoft, borderColor: colors.brand },
  threadBody: { flex: 1, minWidth: 0 },
  threadDate: { fontSize: 13, fontWeight: '700', color: colors.ink },
  threadSub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  assigneeName: { fontSize: 15, fontWeight: '700', color: colors.ink, marginTop: 4 },
  stageRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 8 },
  spaceTypeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  stagePill: {
    minHeight: 38,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  stagePillOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  stagePillText: { fontSize: 12, fontWeight: '600', color: colors.ink },
  stagePillTextOn: { color: '#fff' },
  contactRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12,
    backgroundColor: colors.surface2, borderRadius: 10, marginBottom: 8,
  },
  waRow: { backgroundColor: '#eefbf3' },
  contactBody: { flex: 1 },
  contactLab: { fontSize: 10, fontWeight: '700', color: colors.muted, textTransform: 'uppercase' },
  contactVal: { fontSize: 14, fontWeight: '600', color: colors.ink, marginTop: 2 },
  reqLine: { fontSize: 14, color: colors.ink, marginBottom: 6, lineHeight: 20 },
  enquiry: { fontSize: 14, lineHeight: 21, color: colors.muted },
  muted: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  note: { marginBottom: 12, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  noteMeta: { fontSize: 11, color: colors.muted, marginBottom: 4 },
  noteText: { fontSize: 14, lineHeight: 20, color: colors.ink },
  composer: {
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 10,
  },
  noteInput: {
    minHeight: 72,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.surface2,
  },
  noteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.brand,
    borderRadius: 12,
    paddingVertical: 14,
  },
  noteBtnOff: { opacity: 0.5 },
  noteBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
});
