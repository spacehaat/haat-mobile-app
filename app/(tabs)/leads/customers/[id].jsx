import { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActivityIndicator, Alert, Linking, RefreshControl } from 'react-native';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../../context/AuthContext';
import { canCreateLead, isAdmin } from '../../../../lib/access';
import { mobileApi } from '../../../../lib/api';
import { STATUS_META, formatDay, formatInr } from '../../../../lib/customers';
import ConfirmDialog from '../../../../components/ui/ConfirmDialog';
import { colors } from '../../../../constants/theme';

function Row({ label, value }) {
  if (value == null || value === '' || value === '—') return null;
  return (
    <View style={styles.kv}>
      <Text style={styles.k}>{label}</Text>
      <Text style={styles.v}>{value}</Text>
    </View>
  );
}

function Card({ title, children }) {
  return (
    <View style={styles.card}>
      <Text style={styles.cardTitle}>{title}</Text>
      {children}
    </View>
  );
}

export default function CustomerDetailScreen() {
  const { id } = useLocalSearchParams();
  const customerId = Array.isArray(id) ? id[0] : id;
  const navigation = useNavigation();
  const qc = useQueryClient();
  const { user } = useAuth();
  const admin = isAdmin(user);
  const canEdit = canCreateLead(user);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { data: c, isLoading, error, refetch, isRefetching } = useQuery({
    queryKey: ['customer', customerId],
    queryFn: () => mobileApi.getCustomer(customerId),
    enabled: Boolean(customerId),
  });

  useEffect(() => {
    navigation.setOptions({
      title: c?.name || 'Customer',
      headerRight: canEdit && c
        ? () => (
            <Pressable onPress={() => router.push(`/(tabs)/leads/customers/new?id=${customerId}`)} style={{ marginRight: 12, padding: 4 }} hitSlop={8}>
              <Text style={{ color: colors.brand, fontWeight: '700', fontSize: 15 }}>Edit</Text>
            </Pressable>
          )
        : undefined,
    });
  }, [navigation, c, canEdit, customerId]);

  const delMut = useMutation({
    mutationFn: () => mobileApi.deleteCustomer(customerId),
    onSuccess: () => {
      setConfirmDelete(false);
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.removeQueries({ queryKey: ['customer', customerId] });
      router.back();
    },
    onError: (err) => Alert.alert('Delete failed', err.message || 'Try again'),
  });

  if (isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.brand} />;
  if (error || !c) {
    return <Text style={styles.error}>{error?.message || 'Customer not found'}</Text>;
  }

  const status = STATUS_META[c.status] || STATUS_META.active;
  const phone = String(c.phone || '').replace(/[^\d+]/g, '');
  const waNumber = phone.replace(/\D/g, '').length === 10 ? `91${phone.replace(/\D/g, '')}` : phone.replace(/\D/g, '');
  const monthly = c.seats && c.seatPrice ? c.seats * c.seatPrice : null;

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} tintColor={colors.brand} />}
      >
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <Text style={styles.heroType}>{c.serviceLabel}</Text>
            <View style={[styles.badge, { backgroundColor: status.bg }]}>
              <Text style={[styles.badgeText, { color: status.fg }]}>{status.label}</Text>
            </View>
          </View>
          <Text style={styles.heroName}>{c.name}</Text>
          {c.company ? <Text style={styles.heroSub}>{c.company}</Text> : null}
          <View style={styles.heroStats}>
            <View style={styles.heroStat}>
              <Text style={styles.heroStatLabel}>Amount</Text>
              <Text style={styles.heroStatValue}>{formatInr(c.amount)}</Text>
              {c.paymentStatus ? <Text style={styles.heroStatSub}>{c.paymentStatus}</Text> : null}
            </View>
            <View style={styles.heroStat}>
              <Text style={styles.heroStatLabel}>Amount expiry</Text>
              <Text style={styles.heroStatValue}>{c.amountExpiry ? formatDay(c.amountExpiry) : '—'}</Text>
            </View>
          </View>
        </View>

        {phone || c.email ? (
          <View style={styles.actions}>
            {phone ? (
              <Pressable style={styles.actionBtn} onPress={() => Linking.openURL(`tel:${phone}`)}>
                <Ionicons name="call-outline" size={18} color={colors.brandInk} />
                <Text style={styles.actionText}>Call</Text>
              </Pressable>
            ) : null}
            {waNumber ? (
              <Pressable style={styles.actionBtn} onPress={() => Linking.openURL(`https://wa.me/${waNumber}`)}>
                <Ionicons name="logo-whatsapp" size={18} color="#25D366" />
                <Text style={styles.actionText}>WhatsApp</Text>
              </Pressable>
            ) : null}
            {c.email ? (
              <Pressable style={styles.actionBtn} onPress={() => Linking.openURL(`mailto:${c.email}`)}>
                <Ionicons name="mail-outline" size={18} color={colors.brandInk} />
                <Text style={styles.actionText}>Email</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <Card title="Personal details">
          <Row label="Name" value={c.name} />
          <Row label="Contact number" value={c.phone} />
          <Row label="Email" value={c.email} />
          <Row label="Company" value={c.company} />
        </Card>

        <Card title="Deal">
          <Row label="Closing date" value={c.closingDate ? formatDay(c.closingDate) : ''} />
          <Row label="Amount" value={c.amount != null ? formatInr(c.amount) : ''} />
          <Row label="Amount expiry" value={c.amountExpiry ? formatDay(c.amountExpiry) : ''} />
          <Row label="Payment" value={c.paymentStatus} />
          <Row label="Lease term" value={c.leaseTermMonths ? `${c.leaseTermMonths} month${c.leaseTermMonths === 1 ? '' : 's'}` : ''} />
          <Row label="Start date" value={c.startDate ? formatDay(c.startDate) : ''} />
          <Row label="Lease ends" value={c.leaseEndDate ? formatDay(c.leaseEndDate) : ''} />
          <Row label="Lock-in" value={c.lockinPeriod} />
        </Card>

        <Card title={c.serviceLabel}>
          <Row label="City" value={c.city} />
          <Row label="Area" value={c.location} />
          <Row label={c.service === 'virtual_office' ? 'Centre' : 'Space'} value={c.spaceName} />
          {c.service === 'virtual_office' ? <Row label="Plan" value={c.voPlan} /> : null}
          {c.service !== 'virtual_office' ? (
            <>
              <Row label="Seats" value={c.seats ? String(c.seats) : ''} />
              <Row label="Seat type" value={c.seatType} />
              <Row label="Area (sq ft)" value={c.areaSqft ? Number(c.areaSqft).toLocaleString('en-IN') : ''} />
              <Row label="Price per seat" value={c.seatPrice ? `${formatInr(c.seatPrice)} / month` : ''} />
              <Row label="Monthly total" value={monthly ? formatInr(monthly) : ''} />
            </>
          ) : null}
          <Row label="Operator" value={[c.operatorName, c.operatorPhone].filter(Boolean).join(' · ')} />
        </Card>

        {c.owner?.name || c.notes ? (
          <Card title="More">
            <Row label="Owner" value={c.owner?.name} />
            {c.notes ? <Text style={styles.notes}>{c.notes}</Text> : null}
          </Card>
        ) : null}

        {c.leadId ? (
          <Pressable style={styles.linkRow} onPress={() => router.push(`/(tabs)/leads/${c.leadId}`)}>
            <Ionicons name="people-outline" size={18} color={colors.brand} />
            <Text style={styles.linkText}>Open the lead</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.faint} />
          </Pressable>
        ) : null}

        {admin ? (
          <Pressable style={styles.deleteBtn} onPress={() => setConfirmDelete(true)}>
            <Text style={styles.deleteText}>Delete customer</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <ConfirmDialog
        visible={confirmDelete}
        title="Delete customer"
        message={`Delete ${c.name || 'this customer'}? This cannot be undone.`}
        confirmLabel="Delete"
        busy={delMut.isPending}
        onCancel={() => { if (!delMut.isPending) setConfirmDelete(false); }}
        onConfirm={() => delMut.mutate()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface2 },
  content: { padding: 16, paddingBottom: 48 },
  error: { color: colors.danger, textAlign: 'center', marginTop: 40, paddingHorizontal: 24 },
  hero: { borderRadius: 18, padding: 18, backgroundColor: colors.brandInk },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroType: { fontSize: 12, fontWeight: '800', color: 'rgba(255,255,255,0.85)', textTransform: 'uppercase', letterSpacing: 0.5 },
  heroName: { fontSize: 24, fontWeight: '800', color: '#FFFFFF', marginTop: 8 },
  heroSub: { fontSize: 14, color: 'rgba(255,255,255,0.8)', marginTop: 2 },
  heroStats: { flexDirection: 'row', gap: 10, marginTop: 16 },
  heroStat: { flex: 1, backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12 },
  heroStatLabel: { fontSize: 11, fontWeight: '700', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.4 },
  heroStatValue: { fontSize: 17, fontWeight: '800', color: colors.ink, marginTop: 4 },
  heroStatSub: { fontSize: 12, color: colors.muted, marginTop: 2 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 11, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  actionBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 11, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  actionText: { fontSize: 13, fontWeight: '700', color: colors.ink },
  card: { marginTop: 12, backgroundColor: colors.surface, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: colors.border },
  cardTitle: { fontSize: 13, fontWeight: '800', color: colors.ink, marginBottom: 6 },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  k: { fontSize: 13, color: colors.muted },
  v: { flex: 1, textAlign: 'right', fontSize: 14, color: colors.ink, fontWeight: '600' },
  notes: { fontSize: 14, color: colors.ink, marginTop: 8, lineHeight: 20 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 12, padding: 14, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  linkText: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.ink },
  deleteBtn: { marginTop: 24, alignItems: 'center', paddingVertical: 12 },
  deleteText: { color: colors.danger, fontWeight: '700', fontSize: 14 },
});
