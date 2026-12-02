import { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, FlatList, RefreshControl, ActivityIndicator, ScrollView } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useAuth } from '../../../../context/AuthContext';
import { canCreateLead, isAdmin } from '../../../../lib/access';
import { mobileApi } from '../../../../lib/api';
import { CUSTOMER_SERVICES, STATUS_META, formatDay, formatInr, takenLine } from '../../../../lib/customers';
import { colors } from '../../../../constants/theme';

const STATUS_FILTERS = [
  { key: '', label: 'All' },
  { key: 'expiring', label: 'Expiring soon' },
  { key: 'expired', label: 'Expired' },
];

function CustomerRow({ item, showOwner }) {
  const status = STATUS_META[item.status] || STATUS_META.active;
  const taken = takenLine(item);
  return (
    <Pressable style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]} onPress={() => router.push(`/(tabs)/leads/customers/${item.id}`)}>
      <View style={styles.rowTop}>
        <Text style={styles.rowName} numberOfLines={1}>{item.name || 'Unnamed'}</Text>
        <Text style={styles.rowAmount}>{formatInr(item.amount)}</Text>
      </View>
      <Text style={styles.rowSub} numberOfLines={1}>
        {[item.serviceLabel, taken, item.spaceName || item.city].filter(Boolean).join(' · ')}
      </Text>
      <View style={styles.rowBottom}>
        <View style={[styles.badge, { backgroundColor: status.bg }]}>
          <Text style={[styles.badgeText, { color: status.fg }]}>{status.label}</Text>
        </View>
        <Text style={styles.rowMeta} numberOfLines={1}>
          {item.amountExpiry ? `Amount till ${formatDay(item.amountExpiry)}` : item.closingDate ? `Closed ${formatDay(item.closingDate)}` : ''}
          {showOwner && item.owner?.name ? ` · ${item.owner.name}` : ''}
        </Text>
      </View>
    </Pressable>
  );
}

/** Customers: everyone who took a space through us. Members see the ones they own or added. */
export default function CustomersScreen() {
  const { user } = useAuth();
  const admin = isAdmin(user);
  const canAdd = canCreateLead(user);
  const [searchInput, setSearchInput] = useState('');
  const [service, setService] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');

  // Search once typing pauses.
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const params = useMemo(() => ({ search, service, status, sort: status ? 'expiry' : undefined }), [search, service, status]);

  const listQ = useInfiniteQuery({
    queryKey: ['customers', params],
    queryFn: ({ pageParam }) => mobileApi.listCustomers({ ...params, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
  });

  const items = (listQ.data?.pages || []).flatMap((p) => p.items || []);
  const counts = listQ.data?.pages?.[0]?.counts;

  const header = (
    <View>
      <View style={styles.searchBox}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Name, company, phone…"
          placeholderTextColor={colors.faint}
          value={searchInput}
          onChangeText={setSearchInput}
          autoCorrect={false}
          returnKeyType="search"
        />
        {searchInput ? (
          <Pressable hitSlop={8} onPress={() => setSearchInput('')}>
            <Ionicons name="close-circle" size={18} color={colors.faint} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Pressable style={[styles.chip, !service && styles.chipActive]} onPress={() => setService('')}>
          <Text style={!service ? styles.chipActiveText : styles.chipText}>All{counts ? ` ${counts.all}` : ''}</Text>
        </Pressable>
        {CUSTOMER_SERVICES.map((s) => {
          const on = service === s.value;
          return (
            <Pressable key={s.value} style={[styles.chip, on && styles.chipActive]} onPress={() => setService(on ? '' : s.value)}>
              <Ionicons name={s.icon} size={14} color={on ? '#FFFFFF' : colors.ink} />
              <Text style={on ? styles.chipActiveText : styles.chipText}>
                {s.label}{counts ? ` ${counts[s.value] ?? 0}` : ''}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={styles.statusRow}>
        {STATUS_FILTERS.map((f) => {
          const on = status === f.key;
          const n = f.key && counts ? counts[f.key] : null;
          return (
            <Pressable key={f.key || 'all'} style={[styles.statusBtn, on && styles.statusBtnOn]} onPress={() => setStatus(f.key)}>
              <Text style={[styles.statusText, on && styles.statusTextOn]}>{f.label}{n ? ` (${n})` : ''}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  return (
    <View style={styles.screen}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={header}
        renderItem={({ item }) => <CustomerRow item={item} showOwner={admin} />}
        ListEmptyComponent={
          listQ.isLoading ? (
            <ActivityIndicator style={{ marginTop: 24 }} color={colors.brand} />
          ) : listQ.isError ? (
            <Text style={styles.error}>{listQ.error?.message || 'Could not load customers'}</Text>
          ) : (
            <View style={styles.empty}>
              <Ionicons name="ribbon-outline" size={36} color={colors.faint} />
              <Text style={styles.emptyText}>No customers yet</Text>
              <Text style={styles.emptySub}>Tap + to add one, or open a closed lead and choose “Create customer”.</Text>
            </View>
          )
        }
        onEndReached={() => listQ.hasNextPage && !listQ.isFetchingNextPage && listQ.fetchNextPage()}
        onEndReachedThreshold={0.4}
        ListFooterComponent={listQ.isFetchingNextPage ? <ActivityIndicator style={{ margin: 16 }} color={colors.brand} /> : <View style={{ height: 96 }} />}
        refreshControl={<RefreshControl refreshing={listQ.isRefetching && !listQ.isFetchingNextPage} onRefresh={() => listQ.refetch()} tintColor={colors.brand} />}
        keyboardShouldPersistTaps="handled"
      />
      {canAdd ? (
        <Pressable style={({ pressed }) => [styles.fab, pressed && { opacity: 0.85 }]} onPress={() => router.push('/(tabs)/leads/customers/new')}>
          <Ionicons name="add" size={30} color="#FFFFFF" />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface2 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 12, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  searchInput: { flex: 1, fontSize: 15, color: colors.ink, padding: 0 },
  chips: { paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 13, color: colors.ink, fontWeight: '600' },
  chipActiveText: { fontSize: 13, color: '#FFFFFF', fontWeight: '700' },
  statusRow: { flexDirection: 'row', gap: 6, marginHorizontal: 16, marginTop: 10, marginBottom: 6, padding: 3, borderRadius: 12, backgroundColor: colors.surface },
  statusBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
  statusBtnOn: { backgroundColor: colors.ink },
  statusText: { fontSize: 12, fontWeight: '700', color: colors.muted },
  statusTextOn: { color: '#FFFFFF' },
  row: { marginHorizontal: 16, marginTop: 8, padding: 14, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  rowName: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.ink },
  rowAmount: { fontSize: 15, fontWeight: '800', color: colors.ink },
  rowSub: { fontSize: 13, color: colors.muted, marginTop: 3 },
  rowBottom: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  badgeText: { fontSize: 11, fontWeight: '800' },
  rowMeta: { flex: 1, fontSize: 12, color: colors.muted },
  error: { color: colors.danger, textAlign: 'center', marginTop: 24, paddingHorizontal: 24 },
  empty: { alignItems: 'center', paddingVertical: 40, paddingHorizontal: 32, gap: 6 },
  emptyText: { fontSize: 15, fontWeight: '700', color: colors.ink },
  emptySub: { fontSize: 13, color: colors.muted, textAlign: 'center' },
  fab: {
    position: 'absolute', right: 20, bottom: 24, width: 60, height: 60, borderRadius: 30,
    backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 6,
  },
});
