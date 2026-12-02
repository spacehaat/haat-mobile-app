import { useEffect, useState } from 'react';
import {
  View, Text, TextInput, ScrollView, Pressable, StyleSheet, ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Modal, Switch,
} from 'react-native';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../../../context/AuthContext';
import { isAdmin } from '../../../../lib/access';
import { mobileApi } from '../../../../lib/api';
import { todayIso } from '../../../../lib/expenses';
import {
  CUSTOMER_SERVICES, LEASE_TERMS, PAYMENT_STATUSES, SEAT_TYPES, VO_PLANS, formatDay, formatInr, leaseEndFrom,
} from '../../../../lib/customers';
import DatePickerModal from '../../../../components/expenses/DatePickerModal';
import { colors } from '../../../../constants/theme';

const EMPTY = {
  service: 'coworking',
  name: '', phone: '', email: '', company: '',
  city: '', location: '', spaceName: '', operatorName: '', operatorPhone: '',
  closingDate: todayIso(), startDate: '', leaseEndDate: '', leaseTermMonths: null, lockinPeriod: '',
  amount: '', amountExpiry: '', paymentStatus: '',
  seats: '', seatType: '', seatPrice: '', areaSqft: '', voPlan: '', notes: '',
};

const toText = (v) => (v == null ? '' : String(v));
const toNum = (v) => {
  const n = Number(String(v ?? '').replace(/[,₹\s]/g, ''));
  return String(v ?? '').trim() === '' || !Number.isFinite(n) ? null : n;
};

function Label({ children }) {
  return <Text style={styles.label}>{children}</Text>;
}

function Input(props) {
  return <TextInput placeholderTextColor={colors.faint} {...props} style={[styles.input, props.style]} />;
}

function Chips({ options, value, onChange }) {
  return (
    <View style={styles.wrap}>
      {options.map((o) => {
        const v = typeof o === 'object' ? o.value : o;
        const l = typeof o === 'object' ? o.label : o;
        const on = value === v;
        return (
          <Pressable key={String(v)} style={[styles.pill, on && styles.pillOn]} onPress={() => onChange(on ? (typeof v === 'number' ? null : '') : v)}>
            <Text style={on ? styles.pillOnText : styles.pillText}>{l}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function DateField({ value, placeholder, onPress, onClear }) {
  return (
    <Pressable style={styles.select} onPress={onPress}>
      <Ionicons name="calendar-outline" size={18} color={colors.muted} />
      <Text style={[styles.selectText, !value && { color: colors.faint, fontWeight: '500' }]}>{value ? formatDay(value) : placeholder}</Text>
      {value && onClear ? (
        <Pressable hitSlop={10} onPress={onClear}>
          <Ionicons name="close-circle" size={18} color={colors.faint} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

/**
 * Create a customer (by hand, or `?leadId=` from a lead), or edit one (`?id=`).
 * The space type decides which space fields are asked for.
 */
export default function CustomerFormScreen() {
  const { id, leadId: leadParam } = useLocalSearchParams();
  const editId = typeof id === 'string' && id ? id : null;
  const leadId = typeof leadParam === 'string' && leadParam ? leadParam : null;
  const navigation = useNavigation();
  const qc = useQueryClient();
  const { user } = useAuth();
  const admin = isAdmin(user);

  const [form, setForm] = useState(EMPTY);
  const [ownerId, setOwnerId] = useState(undefined);
  const [ownerName, setOwnerName] = useState('');
  const [markLeadWon, setMarkLeadWon] = useState(true);
  const [loaded, setLoaded] = useState(!editId && !leadId);
  const [saving, setSaving] = useState(false);
  const [dateFor, setDateFor] = useState(null); // which date field the calendar is open for
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [customTerm, setCustomTerm] = useState(false);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    navigation.setOptions({ title: editId ? 'Edit customer' : 'Create customer' });
  }, [navigation, editId]);

  const ownersQ = useQuery({ queryKey: ['customer-owners'], queryFn: () => mobileApi.listCustomerOwners(), enabled: admin });

  useEffect(() => {
    if (editId) {
      mobileApi.getCustomer(editId)
        .then((c) => {
          setForm({
            ...EMPTY,
            ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, k === 'leaseTermMonths' ? c[k] ?? null : toText(c[k])])),
            service: c.service === 'other' ? 'coworking' : c.service,
          });
          setOwnerId(c.owner?.id ?? null);
          setOwnerName(c.owner?.name || '');
          setCustomTerm(c.leaseTermMonths != null && !LEASE_TERMS.includes(c.leaseTermMonths));
          setLoaded(true);
        })
        .catch((err) => {
          Alert.alert('Could not open customer', err.message || 'Try again');
          router.back();
        });
      return;
    }
    if (leadId) {
      mobileApi.getCustomerDraftFromLead(leadId)
        .then(({ existingCustomerId, draft }) => {
          if (existingCustomerId) {
            Alert.alert('Already a customer', 'This lead has already been added as a customer.', [
              { text: 'Open it', onPress: () => router.replace(`/(tabs)/leads/customers/${existingCustomerId}`) },
            ]);
            return;
          }
          setForm((f) => ({
            ...f,
            service: draft.service || f.service,
            name: draft.name || '',
            phone: draft.phone || '',
            email: draft.email || '',
            company: draft.company || '',
            city: draft.city || '',
            location: draft.location || '',
            seats: toText(draft.seats),
            closingDate: draft.closingDate || f.closingDate,
          }));
          setOwnerId(draft.ownerId ?? undefined);
          setOwnerName(draft.ownerName || '');
          setLoaded(true);
        })
        .catch((err) => {
          Alert.alert('Could not open the lead', err.message || 'Try again');
          router.back();
        });
    }
  }, [editId, leadId]);

  const autoLeaseEnd = leaseEndFrom(form.startDate, form.leaseTermMonths);

  const save = async () => {
    if (!form.name.trim()) return Alert.alert('Name needed', "Enter the customer's name.");
    if (!form.phone.trim() && !form.email.trim()) return Alert.alert('Contact needed', 'Add a contact number or email.');
    const vo = form.service === 'virtual_office';
    const payload = {
      service: form.service,
      name: form.name.trim(),
      phone: form.phone.trim(),
      email: form.email.trim(),
      company: form.company.trim(),
      city: form.city.trim(),
      location: form.location.trim(),
      spaceName: form.spaceName.trim(),
      operatorName: form.operatorName.trim(),
      operatorPhone: form.operatorPhone.trim(),
      closingDate: form.closingDate || '',
      startDate: form.startDate || '',
      leaseEndDate: form.leaseEndDate || '',
      leaseTermMonths: form.leaseTermMonths ?? null,
      lockinPeriod: form.lockinPeriod.trim(),
      amount: toNum(form.amount),
      amountExpiry: form.amountExpiry || '',
      paymentStatus: form.paymentStatus || '',
      seats: vo ? null : toNum(form.seats),
      seatType: form.service === 'coworking' ? form.seatType : '',
      seatPrice: vo ? null : toNum(form.seatPrice),
      areaSqft: form.service === 'managed_office' ? toNum(form.areaSqft) : null,
      voPlan: vo ? form.voPlan : '',
      notes: form.notes.trim(),
      ...(admin && ownerId !== undefined ? { ownerId } : {}),
    };
    setSaving(true);
    try {
      const saved = editId
        ? await mobileApi.updateCustomer(editId, payload)
        : await mobileApi.createCustomer({ ...payload, ...(leadId ? { leadId, markLeadWon } : {}) });
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['customer'] });
      if (leadId) {
        qc.invalidateQueries({ queryKey: ['lead', leadId] });
        qc.invalidateQueries({ queryKey: ['lead-customer', leadId] });
        qc.invalidateQueries({ queryKey: ['leads'] });
      }
      if (editId) router.back();
      else router.replace(`/(tabs)/leads/customers/${saved.id}`);
    } catch (err) {
      Alert.alert('Could not save', err.message || 'Try again');
    } finally {
      setSaving(false);
    }
  };

  if (!loaded) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.brand} />;

  const svc = form.service;
  const monthly = toNum(form.seats) && toNum(form.seatPrice) ? toNum(form.seats) * toNum(form.seatPrice) : null;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {leadId ? (
          <View style={styles.banner}>
            <Ionicons name="information-circle-outline" size={18} color={colors.brandInk} />
            <Text style={styles.bannerText}>Filled in from the lead. Check the details and add the deal.</Text>
          </View>
        ) : null}

        <Label>Space type</Label>
        <View style={styles.segment}>
          {CUSTOMER_SERVICES.map((s) => {
            const on = svc === s.value;
            return (
              <Pressable key={s.value} style={[styles.segBtn, on && styles.segBtnOn]} onPress={() => set('service', s.value)}>
                <Ionicons name={s.icon} size={16} color={on ? '#FFFFFF' : colors.ink} />
                <Text style={[styles.segText, on && styles.segTextOn]} numberOfLines={1}>{s.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.section}>Personal details</Text>
        <Label>Name *</Label>
        <Input value={form.name} onChangeText={(t) => set('name', t)} placeholder="Customer's full name" maxLength={120} />
        <Label>Contact number</Label>
        <Input value={form.phone} onChangeText={(t) => set('phone', t)} placeholder="10-digit mobile" keyboardType="phone-pad" maxLength={20} />
        <Label>Email ID</Label>
        <Input value={form.email} onChangeText={(t) => set('email', t)} placeholder="name@company.com" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={160} />
        <Label>Company</Label>
        <Input value={form.company} onChangeText={(t) => set('company', t)} placeholder="Optional" maxLength={160} />

        <Text style={styles.section}>Deal</Text>
        <Label>Closing date</Label>
        <DateField value={form.closingDate} placeholder="Choose" onPress={() => setDateFor('closingDate')} />
        <Label>Amount (₹)</Label>
        <Input value={form.amount} onChangeText={(t) => set('amount', t.replace(/[^0-9.]/g, ''))} placeholder="0" keyboardType="decimal-pad" maxLength={12} />
        <Label>Amount expiry</Label>
        <DateField value={form.amountExpiry} placeholder="When the paid amount runs out" onPress={() => setDateFor('amountExpiry')} onClear={() => set('amountExpiry', '')} />
        <Label>Payment status</Label>
        <Chips options={PAYMENT_STATUSES} value={form.paymentStatus} onChange={(v) => set('paymentStatus', v)} />
        <Label>Lease term</Label>
        <Chips
          options={[...LEASE_TERMS.map((m) => ({ value: m, label: `${m} mo` })), { value: 'custom', label: 'Other' }]}
          value={customTerm ? 'custom' : form.leaseTermMonths}
          onChange={(v) => {
            if (v === 'custom') {
              setCustomTerm(true);
              return;
            }
            setCustomTerm(false);
            set('leaseTermMonths', typeof v === 'number' ? v : null);
          }}
        />
        {customTerm ? (
          <Input
            value={toText(form.leaseTermMonths)}
            onChangeText={(t) => set('leaseTermMonths', toNum(t.replace(/\D/g, '')))}
            placeholder="Months"
            keyboardType="number-pad"
            maxLength={3}
          />
        ) : null}
        <Label>Start date</Label>
        <DateField value={form.startDate} placeholder="Optional" onPress={() => setDateFor('startDate')} onClear={() => set('startDate', '')} />
        <Label>Lease end</Label>
        <DateField
          value={form.leaseEndDate}
          placeholder={autoLeaseEnd ? `${formatDay(autoLeaseEnd)} (start + term)` : 'Worked out from start + term'}
          onPress={() => setDateFor('leaseEndDate')}
          onClear={() => set('leaseEndDate', '')}
        />
        <Label>Lock-in period</Label>
        <Input value={form.lockinPeriod} onChangeText={(t) => set('lockinPeriod', t)} placeholder="e.g. 6 months" maxLength={60} />

        <Text style={styles.section}>{CUSTOMER_SERVICES.find((s) => s.value === svc)?.label}</Text>
        <Label>City</Label>
        <Input value={form.city} onChangeText={(t) => set('city', t)} placeholder="e.g. Gurugram" maxLength={80} />
        <Label>Area / location</Label>
        <Input value={form.location} onChangeText={(t) => set('location', t)} placeholder="e.g. Sohna Road" maxLength={120} />
        <Label>{svc === 'virtual_office' ? 'Centre / address provider' : 'Space name'}</Label>
        <Input value={form.spaceName} onChangeText={(t) => set('spaceName', t)} placeholder="e.g. Vision Cowork" maxLength={160} />

        {svc === 'virtual_office' ? (
          <>
            <Label>Plan</Label>
            <Chips options={VO_PLANS} value={form.voPlan} onChange={(v) => set('voPlan', v)} />
          </>
        ) : (
          <>
            <Label>No. of seats</Label>
            <Input value={form.seats} onChangeText={(t) => set('seats', t.replace(/\D/g, ''))} placeholder="0" keyboardType="number-pad" maxLength={6} />
            {svc === 'coworking' ? (
              <>
                <Label>Seat type</Label>
                <Chips options={SEAT_TYPES} value={form.seatType} onChange={(v) => set('seatType', v)} />
              </>
            ) : (
              <>
                <Label>Area (sq ft)</Label>
                <Input value={form.areaSqft} onChangeText={(t) => set('areaSqft', t.replace(/\D/g, ''))} placeholder="0" keyboardType="number-pad" maxLength={8} />
              </>
            )}
            <Label>Price per seat / month (₹)</Label>
            <Input value={form.seatPrice} onChangeText={(t) => set('seatPrice', t.replace(/[^0-9.]/g, ''))} placeholder="0" keyboardType="decimal-pad" maxLength={10} />
            {monthly ? <Text style={styles.hint}>{formatInr(monthly)} a month for all seats</Text> : null}
          </>
        )}
        <Label>Operator contact</Label>
        <Input value={form.operatorName} onChangeText={(t) => set('operatorName', t)} placeholder="Name (optional)" maxLength={120} />
        <Input value={form.operatorPhone} onChangeText={(t) => set('operatorPhone', t)} placeholder="Phone (optional)" keyboardType="phone-pad" maxLength={20} />

        <Text style={styles.section}>More</Text>
        {admin ? (
          <>
            <Label>Owner</Label>
            <Pressable style={styles.select} onPress={() => setOwnerOpen(true)}>
              <Ionicons name="person-circle-outline" size={20} color={colors.muted} />
              <Text style={styles.selectText}>{ownerName || 'No one'}</Text>
              <Ionicons name="chevron-down" size={18} color={colors.muted} />
            </Pressable>
          </>
        ) : null}
        <Label>Notes</Label>
        <Input value={form.notes} onChangeText={(t) => set('notes', t)} placeholder="Anything to remember" multiline maxLength={2000} style={styles.notes} />

        {!editId && leadId ? (
          <View style={styles.switchRow}>
            <Text style={styles.switchText}>Move the lead to “Deal Done”</Text>
            <Switch value={markLeadWon} onValueChange={setMarkLeadWon} trackColor={{ true: colors.brand }} />
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable style={[styles.saveBtn, saving && { opacity: 0.6 }]} onPress={save} disabled={saving}>
          {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.saveText}>{editId ? 'Save changes' : 'Create customer'}</Text>}
        </Pressable>
      </View>

      <DatePickerModal
        visible={Boolean(dateFor)}
        value={dateFor ? form[dateFor] || todayIso() : todayIso()}
        allowFuture={dateFor !== 'closingDate'}
        onSelect={(iso) => set(dateFor, iso)}
        onClose={() => setDateFor(null)}
      />

      <Modal visible={ownerOpen} transparent animationType="fade" onRequestClose={() => setOwnerOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOwnerOpen(false)}>
          <Pressable style={styles.sheet} onPress={() => {}}>
            <Text style={styles.sheetTitle}>Owner</Text>
            <ScrollView style={{ maxHeight: 380 }}>
              {[{ id: null, name: 'No one' }, ...(ownersQ.data || [])].map((o) => (
                <Pressable
                  key={o.id || 'none'}
                  style={styles.ownerRow}
                  onPress={() => {
                    setOwnerId(o.id);
                    setOwnerName(o.id ? o.name : '');
                    setOwnerOpen(false);
                  }}
                >
                  <Text style={styles.ownerName}>{o.name}{o.role === 'admin' ? ' (admin)' : ''}</Text>
                  {(ownerId ?? null) === o.id ? <Ionicons name="checkmark" size={18} color={colors.brand} /> : null}
                </Pressable>
              ))}
              {ownersQ.isLoading ? <ActivityIndicator color={colors.brand} /> : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { padding: 16, paddingBottom: 40 },
  banner: { flexDirection: 'row', gap: 8, alignItems: 'center', padding: 12, borderRadius: 12, backgroundColor: colors.brandSoft, marginBottom: 4 },
  bannerText: { flex: 1, fontSize: 13, color: colors.brandInk, fontWeight: '600' },
  section: { fontSize: 17, fontWeight: '800', color: colors.ink, marginTop: 28 },
  label: { fontSize: 12, fontWeight: '800', color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 16, marginBottom: 8 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: colors.ink, marginBottom: 6 },
  notes: { minHeight: 80, textAlignVertical: 'top' },
  hint: { fontSize: 12, color: colors.muted },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pill: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, backgroundColor: colors.surface2 },
  pillOn: { backgroundColor: colors.ink },
  pillText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  pillOnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  segment: { flexDirection: 'row', gap: 6 },
  segBtn: { flex: 1, alignItems: 'center', gap: 4, paddingVertical: 11, paddingHorizontal: 4, borderRadius: 12, backgroundColor: colors.surface2 },
  segBtnOn: { backgroundColor: colors.brand },
  segText: { fontSize: 12, fontWeight: '700', color: colors.ink },
  segTextOn: { color: '#FFFFFF' },
  select: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12 },
  selectText: { flex: 1, fontSize: 15, color: colors.ink, fontWeight: '600' },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 20, padding: 12, borderRadius: 12, backgroundColor: colors.surface2 },
  switchText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  footer: { padding: 16, paddingBottom: 24, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  saveBtn: { backgroundColor: colors.brand, borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  saveText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', padding: 24 },
  sheet: { backgroundColor: colors.surface, borderRadius: 18, padding: 16 },
  sheetTitle: { fontSize: 16, fontWeight: '800', color: colors.ink, marginBottom: 8 },
  ownerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  ownerName: { fontSize: 15, color: colors.ink, fontWeight: '600' },
});
