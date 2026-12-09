// Kanavoogle: the blockchain network, and any school's wallets checked
// against that school's records (the school's own Blockchain Ledger screen).
import { useState } from 'react';
import type { Page } from '../../types';
import { useApiData } from '../../lib/api';
import { Select } from '../../components/ui';
import LedgerOverview from '../LedgerOverview';

interface Props { setPage: (p: Page) => void; }

export default function PlatformLedger({ setPage }: Props) {
  const schools = useApiData<{ schools: { id: string; name: string }[] }>('/platform/schools', { schools: [] });
  const [school, setSchool] = useState('');
  const chosen = school || schools.data.schools[0]?.id || '';
  return (
    <LedgerOverview
      setPage={setPage}
      source={chosen ? `/platform/ledger?school=${chosen}` : '/platform/ledger'}
      toolbar={
        <div className="flex items-center gap-2">
          <label htmlFor="ledger-school" className="text-sm text-gray-500 font-body">School</label>
          <Select id="ledger-school" value={chosen} onChange={(e) => setSchool(e.target.value)} className="max-w-xs">
            {schools.data.schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>
      }
    />
  );
}
