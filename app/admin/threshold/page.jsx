"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { createClient } from "../../../lib/supabase/client";
import { getStockThreshold, isLowStock } from "../../../helpers/inventoryHelpers";
import { TableSkeleton } from "../../components/Skeleton";

const supabase = createClient();

export default function AdminThreshold() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  const fetchLowStockProducts = useCallback(async () => {
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const sevenDaysAgo = new Date(startOfToday);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

    const [inventoryResult, posResult, reservationResult] = await Promise.all([
      supabase
        .from("Inventory")
        .select(
          "id, item_name, item_image, brand, category, stock, reorder_point",
        )
        .order("stock", { ascending: true }),
      supabase
        .from("POS")
        .select("product_id, created_at")
        .gte("created_at", sevenDaysAgo.toISOString()),
      supabase
        .from("Reservation")
        .select("inventory_id, created_at, fulfillment_status")
        .or("payment_status.eq.Paid,fulfillment_status.eq.Completed")
        .gte("created_at", sevenDaysAgo.toISOString()),
    ]);

    const error =
      inventoryResult.error || posResult.error || reservationResult.error;
    if (error) {
      console.error("Error fetching low stock products:", error);
      setErrorMessage("Unable to load low stock products. Please try again.");
      setLoading(false);
      return;
    }

    const salesByProduct = new Map();
    const sales = [
      ...(posResult.data || []).map(({ product_id, created_at }) => ({
        productId: product_id,
        createdAt: created_at,
      })),
      ...(reservationResult.data || [])
        .filter(
          ({ fulfillment_status }) =>
            !["Cancelled", "Declined"].includes(fulfillment_status),
        )
        .map(({ inventory_id, created_at }) => ({
          productId: inventory_id,
          createdAt: created_at,
        })),
    ];

    sales.forEach(({ productId, createdAt }) => {
      if (productId == null || !createdAt) return;

      const key = String(productId);
      const stats = salesByProduct.get(key) || {
        purchasesToday: 0,
        soldWithinSevenDays: false,
      };
      stats.soldWithinSevenDays = true;
      if (new Date(createdAt) >= startOfToday) stats.purchasesToday += 1;
      salesByProduct.set(key, stats);
    });

    const productsWithThresholds = (inventoryResult.data || []).map((item) => {
      const baseThreshold = getStockThreshold(item);
      const sales = salesByProduct.get(String(item.id));
      const threshold =
        sales?.purchasesToday > 2
          ? baseThreshold + 2
          : !sales?.soldWithinSevenDays
            ? Math.max(2, baseThreshold - 2)
            : baseThreshold;

      return { ...item, reorder_point: threshold };
    });

    setProducts(productsWithThresholds.filter(isLowStock));
    setErrorMessage("");
    setLoading(false);
  }, []);

  useEffect(() => {
    const initialize = async () => {
      await fetchLowStockProducts();
    };
    initialize();
  }, [fetchLowStockProducts]);

  return (
    <main className="pl-0 lg:pl-[var(--sidebar-width)] ml-5 pt-24 lg:pt-5 px-6 lg:px-8 pb-12 min-h-screen transition-all duration-300">
      <header className="mb-8">
        <h1 className="text-4xl sm:text-5xl lg:text-6xl text-font-color font-black font-headline tracking-tighter uppercase italic leading-none">
          Threshold
        </h1>
        <p className="mt-4 text-sm sm:text-base text-white/60 font-headline uppercase tracking-widest">
          Products that need urgent restocking
        </p>
      </header>

      <section className="bg-secondary-container rounded-lg shadow-lg/30 overflow-hidden">
        <div className="flex items-center justify-between gap-4 p-5 border-b border-primary-container">
          <div className="flex items-center gap-3">
            <span className="material-symbols-outlined text-red-400">warning</span>
            <h2 className="text-md sm:text-lg text-primary-container font-black font-headline uppercase tracking-[0.2em]">
              Low Stock Products
            </h2>
          </div>
          {!loading && (
            <span className="px-3 py-1 rounded-full bg-red-500/15 text-red-300 font-bold">
              {products.length} urgent
            </span>
          )}
        </div>

        {loading ? (
          <div className="p-5">
            <TableSkeleton columns={5} rows={5} />
          </div>
        ) : errorMessage ? (
          <div className="p-10 text-center">
            <p role="alert" className="text-red-300 font-bold">
              {errorMessage}
            </p>
            <button
              onClick={() => {
                setLoading(true);
                setErrorMessage("");
                fetchLowStockProducts();
              }}
              className="mt-4 px-5 py-2 rounded-lg bg-primary-container text-black font-bold uppercase tracking-wider"
            >
              Try Again
            </button>
          </div>
        ) : products.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left border-collapse">
              <thead className="bg-input-field border-b border-primary-container">
                <tr>
                  {["Product", "Brand", "Category", "Stock", "Status"].map(
                    (heading) => (
                      <th
                        key={heading}
                        className="px-6 py-4 text-center text-sm font-black font-headline uppercase tracking-[0.2em] text-primary-container"
                      >
                        {heading}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {products.map((item) => (
                  <tr
                    key={item.id}
                    className="border-b border-primary-container/50 hover:bg-white/[0.03] transition-colors"
                  >
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-4">
                        <Image
                          src={item.item_image || "/placeholder-car.png"}
                          alt={item.item_name || "Product"}
                          width={64}
                          height={64}
                          className="w-16 h-16 object-cover rounded bg-black/40 border border-white/10"
                        />
                        <span className="font-bold uppercase text-white">
                          {item.item_name}
                        </span>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-center uppercase text-white/80">
                      {item.brand || "—"}
                    </td>
                    <td className="px-6 py-4 text-center uppercase text-white/80">
                      {item.category || "—"}
                    </td>
                    <td className="px-6 py-4 text-center">
                      <span className="text-red-300 bg-red-500/15 px-3 py-1 rounded font-black text-lg">
                        {item.stock}/{getStockThreshold(item)}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-center gap-2 text-red-300 font-black uppercase tracking-wider">
                        <span className="material-symbols-outlined">warning</span>
                        {Number(item.stock) === 0 ? "Out of Stock" : "Urgent"}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center py-20 text-center text-white/50">
            <span className="material-symbols-outlined text-6xl mb-4">
              inventory
            </span>
            <p className="font-headline font-black uppercase tracking-widest">
              No low stock products
            </p>
            <p className="mt-2 text-sm">All products are above their threshold.</p>
          </div>
        )}
      </section>
    </main>
  );
}
