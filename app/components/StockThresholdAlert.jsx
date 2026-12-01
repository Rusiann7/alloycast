"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "../../lib/supabase/client";
import { isLowStock } from "../../helpers/inventoryHelpers";
import CriticalStockModal from "./CriticalStockModal";

const supabase = createClient();
const getAlertFlagKey = (userId) => `threshold-alert-shown:${userId}`;

export default function StockThresholdAlert() {
  const pathname = usePathname();
  const router = useRouter();
  const activeUserId = useRef(null);
  const handledUserId = useRef(null);
  const requestId = useRef(0);
  const [products, setProducts] = useState([]);
  const [isOpen, setIsOpen] = useState(false);

  const closeAlert = useCallback(() => setIsOpen(false), []);
  const proceedToThreshold = useCallback(() => {
    setIsOpen(false);
    router.push("/admin/threshold");
  }, [router]);

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session?.user?.id) {
        const userId = session.user.id;
        if (activeUserId.current !== userId) {
          window.sessionStorage.removeItem(getAlertFlagKey(userId));
          activeUserId.current = userId;
          handledUserId.current = null;
        }
      }

      if (event === "SIGNED_OUT") {
        requestId.current += 1;
        if (activeUserId.current) {
          window.sessionStorage.removeItem(
            getAlertFlagKey(activeUserId.current),
          );
        }
        activeUserId.current = null;
        handledUserId.current = null;
        setProducts([]);
        setIsOpen(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (pathname !== "/admin/dashboard") return undefined;

    const currentRequestId = ++requestId.current;
    const checkInventory = async () => {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();

      if (currentRequestId !== requestId.current) return;
      if (authError) {
        console.error("Unable to verify admin session for stock alert:", authError);
        return;
      }
      if (!user || handledUserId.current === user.id) return;

      activeUserId.current = user.id;
      const alertFlagKey = getAlertFlagKey(user.id);
      if (window.sessionStorage.getItem(alertFlagKey) === "true") {
        handledUserId.current = user.id;
        return;
      }

      handledUserId.current = user.id;
      const { data, error } = await supabase
        .from("Inventory")
        .select("item_name, item_image, brand, stock, reorder_point");

      if (currentRequestId !== requestId.current) return;
      if (error) {
        handledUserId.current = null;
        console.error("Unable to fetch inventory for stock alert:", error);
        return;
      }

      const lowStockProducts = (data || []).filter(isLowStock);
      if (lowStockProducts.length > 0) {
        window.sessionStorage.setItem(alertFlagKey, "true");
        setProducts(lowStockProducts);
        setIsOpen(true);
      }
    };

    checkInventory();

    return () => {
      requestId.current += 1;
    };
  }, [pathname]);

  return (
    <CriticalStockModal
      isOpen={isOpen}
      onClose={closeAlert}
      onProceed={proceedToThreshold}
      items={products}
    />
  );
}
