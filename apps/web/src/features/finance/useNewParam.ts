import { useEffect } from 'react';
import { useSearchParams } from 'react-router';

/** Opens a "create" dialog when the URL has ?new=1 (used by the quick-actions menu). */
export function useNewParam(open: () => void) {
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (params.get('new') === '1') {
      open();
      params.delete('new');
      setParams(params, { replace: true });
    }
  }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
}
