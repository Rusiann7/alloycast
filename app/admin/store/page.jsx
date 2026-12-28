"use client";

import { useState, useEffect, useCallback } from "react";
import { createClient } from "../../../lib/supabase/client";
import dynamic from "next/dynamic";
import Image from "next/image";
import { TableSkeleton } from "../../components/Skeleton";
import { DateRangePicker } from "../../../components/DateRangePicker";
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { styleWorksheet } from "../../../utils/excelFormatter";

const DynamicToast = dynamic(() => import("../../components/Toast"));
const DynamicPOSModal = dynamic(() => import("../../components/POSModal"));
const DynamicScanner = dynamic(() => import("../../components/Scanner"));

export default function StorePage() {
  const [isOpen, setIsOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [inventory, setInventory] = useState([]);
  const [posDB, setPos] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [orderOption, setOrderOptions] = useState("Order");
  const [currentPage, setCurrentPage] = useState(1);
  // Reports tab date range (object form for DateRangePicker, defaults to last 30 days)
  const [reportDateRange, setReportDateRange] = useState({
    from: new Date(new Date().setDate(new Date().getDate() - 30)),
    to: new Date(),
  });
  const [loadingInventory, setLoadingInventory] = useState(true);
  const [loadingPos, setLoadingPos] = useState(true);
  const [toast, setToast] = useState({
    visible: false,
    message: "",
    type: "error",
  });
  const [activeTab, setActiveTab] = useState("Point of Sales");
  const [reportTypeFilter, setReportTypeFilter] = useState("All");

  const supabase = createClient();
  const itemsPerPage = 5;

  const filteredPosDB =
    reportTypeFilter === "All"
      ? posDB
      : posDB.filter((pos) => pos.type === reportTypeFilter);

  const transaction = filteredPosDB.length;

  const showToast = (message, type = "error") => {
    setToast({ visible: true, message, type });
    setTimeout(() => setToast((prev) => ({ ...prev, visible: false })), 4000);
  };

  // Fetch Inventory Products
  const fetchInventoryProduct = useCallback(async () => {
    try {
      let { data, error } = await supabase
        .from("Inventory")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) throw error;
      setInventory(data || []);
      console.log("Product Fetched successfully");
    } catch (error) {
      showToast("Error fetching products from Inventory");
      console.error(error.message);
    } finally {
      setLoadingInventory(false);
    }
  }, [supabase]);

  useEffect(() => {
    const initializeFunction = async () => {
      fetchInventoryProduct();
    };
    initializeFunction();
  }, [fetchInventoryProduct]);

  // Helper: build a local-timezone-aware ISO string (avoids UTC shift)
  const toLocalISO = (date) => {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  };

  // Fetch Filtered POS Data based on DateRangePicker selection
  const fetchPOSData = useCallback(async () => {
    if (!reportDateRange?.from) return;
    try {
      const startDate = new Date(reportDateRange.from);
      startDate.setHours(0, 0, 0, 0);
      const endDate = new Date(reportDateRange.to || reportDateRange.from);
      endDate.setHours(23, 59, 59, 999);

      const [posResult, reservationResult] = await Promise.all([
        supabase
          .from("POS")
          .select(
            `id,
            product_id,
            quantity,
            created_at,
            name,
            email,
            Inventory!product_id (
              id,
              item_name,
              brand,
              item_image,
              price,
              category
            )`,
          )
          .gte("created_at", toLocalISO(startDate))
          .lte("created_at", toLocalISO(endDate)),
        supabase
          .from("Reservation")
          .select(
            "*, Users(email), Inventory(item_name, brand, item_image, price, category)",
          )
          .gte("created_at", toLocalISO(startDate))
          .lte("created_at", toLocalISO(endDate)),
      ]);

      if (posResult.error) throw posResult.error;
      if (reservationResult.error) throw reservationResult.error;

      const posRows = (posResult.data || []).map((pos) => ({
        ...pos,
        type: "POS",
      }));
      const reservationRows = (reservationResult.data || []).map(
        (reservation) => ({
          id: reservation.id,
          quantity: reservation.quantity,
          created_at: reservation.created_at,
          name: reservation.customer_name,
          email: reservation.Users?.email,
          Inventory: reservation.Inventory,
          type: "Reservation",
        }),
      );

      setPos(
        [...posRows, ...reservationRows].sort(
          (first, second) =>
            new Date(second.created_at) - new Date(first.created_at),
        ),
      );
    } catch (error) {
      console.error("Error fetching POS records:", error);
    } finally {
      setLoadingPos(false);
    }
  }, [supabase, reportDateRange]);

  // Triggers whenever reportDateRange changes
  useEffect(() => {
    fetchPOSData();
  }, [fetchPOSData]);

  // Derived Values calculated instantly on every render update
  const totalProductStock = inventory.reduce(
    (sum, item) => sum + (Number(item.stock) || 0),
    0,
  );

  const searchedInventory = inventory.filter((item) =>
    item.item_name.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const totalProducts = searchedInventory.length;

  // Dynamically computes total earnings for the specific fetched date block
  const dynamicSalesTotal = filteredPosDB.reduce((sum, currentItem) => {
    const itemPrice = currentItem.Inventory?.price || 0;
    const quantityCount = currentItem.quantity || 0;
    return sum + itemPrice * quantityCount;
  }, 0);

  // Inline sales label derived from DateRangePicker selection
  const getSalesLabel = () => {
    if (!reportDateRange?.from) return "Sales";
    const fromStr = new Date(reportDateRange.from).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const toStr = reportDateRange.to
      ? new Date(reportDateRange.to).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : fromStr;
    return `Sales (${fromStr} – ${toStr})`;
  };

  const getDateBadge = () => {
    if (!reportDateRange?.from) return "—";
    const from = new Date(reportDateRange.from).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
    const to = reportDateRange.to
      ? new Date(reportDateRange.to).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : new Date(reportDateRange.from).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        });
    return `${from} – ${to}`;
  };

  const exportSalesData = async () => {
    try {
      if (!filteredPosDB || filteredPosDB.length === 0) {
        showToast("No data available to export.", "error");
        return;
      }

      let grandTotal = 0;

      const salesExport = filteredPosDB.map((pos) => {
        const price = pos.Inventory?.price || 0;
        const quantity = pos.quantity || 0;
        const revenue = price * quantity;
        grandTotal += revenue;

        return {
          "Transaction ID": pos.id,
          "Date Purchased": new Date(pos.created_at).toLocaleDateString(),
          "Product Name": pos.Inventory?.item_name || "N/A",
          Brand: pos.Inventory?.brand || "N/A",
          Category: pos.Inventory?.category || "N/A",
          Type: pos.type,
          "Price (PHP)": price,
          Quantity: quantity,
          "Total Revenue (PHP)": revenue,
          Name: pos.name || "N/A",
          Email: pos.email || "N/A",
        };
      });

      salesExport.push({
        "Transaction ID": "Grand Total",
        "Date Purchased": "",
        "Product Name": "",
        Brand: "",
        Category: "",
        Type: "",
        "Price (PHP)": "",
        Quantity: "",
        "Total Revenue (PHP)": grandTotal,
        Name: "",
        Email: "",
      });

      const worksheet = XLSX.utils.json_to_sheet(salesExport);
      styleWorksheet(worksheet, salesExport);

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Sales Report");

      const fromStr = new Date(reportDateRange?.from || new Date())
        .toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
        .replace(/\s+/g, "_");
      const toStr = new Date(reportDateRange?.to || new Date())
        .toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
        .replace(/\s+/g, "_");

      XLSX.writeFile(workbook, `Sales_Report_${fromStr}_to_${toStr}.xlsx`);

      const pdf = new jsPDF({ orientation: "portrait" });
      const logo = await fetch("/logo.jpg")
        .then((response) => response.blob())
        .then(
          (blob) =>
            new Promise((resolve) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(reader.result);
              reader.readAsDataURL(blob);
            }),
        );

      const { data: authData } = await supabase.auth.getUser();
      const adminName =
        [
          authData?.user?.user_metadata?.first_name,
          authData?.user?.user_metadata?.last_name,
        ]
          .filter(Boolean)
          .join(" ") ||
        authData?.user?.email ||
        "Admin";

      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageCenterX = pageWidth / 2;
      const logoWidth = 25;
      const logoY = 12;
      const logoHeight =
        (pdf.getImageProperties(logo).height /
          pdf.getImageProperties(logo).width) *
        logoWidth;

      pdf.setTextColor(0, 0, 0);
      pdf.addImage(
        logo,
        "JPEG",
        pageCenterX - logoWidth / 2,
        logoY,
        logoWidth,
        logoHeight,
      );

      pdf.setFontSize(18);
      pdf.setFont("helvetica", "bold");
      pdf.text("Ethan Marcus Diecast", pageCenterX, logoY + logoHeight + 16, {
        align: "center",
      });

      const leftColumnX = 16;

      pdf.setFontSize(16);
      pdf.setFont("helvetica", "bold");
      pdf.text("Sales Report", leftColumnX, logoY + logoHeight + 42, {
        align: "left",
      });

      pdf.setFontSize(10);
      pdf.setFont("helvetica", "normal");
      pdf.text(
        `${new Date(reportDateRange?.from || new Date()).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })} - ${new Date(reportDateRange?.to || new Date()).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })}`,
        leftColumnX,
        logoY + logoHeight + 50,
        { align: "left" },
      );

      const pdfHeaderLabels = {
        "Transaction ID": "ID",
        "Price (PHP)": "Price",
        Quantity: "QNT",
        "Total Revenue (PHP)": "Total Revenue",
      };
      const pdfHeaders = [
        "#",
        ...Object.keys(salesExport[0]).map(
          (header) => pdfHeaderLabels[header] || header,
        ),
      ];
      const currencyFormatter = new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP",
      });
      const pdfRows = salesExport.slice(0, -1).map((row, index) => [
        index + 1,
        ...Object.entries(row).map(([header, value]) =>
          ["Price (PHP)", "Total Revenue (PHP)"].includes(header) &&
          typeof value === "number"
            ? currencyFormatter.format(value)
            : value,
        ),
      ]);

      autoTable(pdf, {
        startY: logoY + logoHeight + 58,
        theme: "grid",
        headStyles: {
          fillColor: [255, 220, 80],
          textColor: [0, 0, 0],
          fontStyle: "bold",
          fontSize: 7,
        },
        styles: { textColor: 0, fontSize: 7, cellPadding: 1.5 },
        head: [pdfHeaders],
        body: pdfRows,
        foot: [
          [
            {
              content: "Grand Total",
              colSpan: 9,
              styles: { halign: "right", fontStyle: "bold" },
            },
            {
              content: currencyFormatter.format(grandTotal),
              styles: { fontStyle: "bold" },
            },
            "",
            "",
          ],
        ],
        footStyles: { fillColor: [245, 245, 245], textColor: [0, 0, 0] },
      });

      const preparedByY = pdf.internal.pageSize.getHeight() - 26;
      pdf.setFontSize(10);
      pdf.setFont("helvetica", "normal");
      pdf.text("Prepared By:", leftColumnX, preparedByY, { align: "left" });
      pdf.setFont("helvetica", "bold");
      pdf.text(adminName, leftColumnX, preparedByY + 8, { align: "left" });

      pdf.save(`Sales_Report_${fromStr}_to_${toStr}.pdf`);
      showToast("Sales report exported successfully!", "success");
    } catch (err) {
      showToast("Failed to export sales data.", "error");
      console.error(err);
    }
  };

  const scannerModal = () => setScannerOpen(true);

  const confirmItems = (item) => {
    if (item.stock <= 0) {
      setOrderOptions("Reservation");
    }
    setSelectedItem(item);
    setIsOpen(true);
  };

  const handelScannedBarCode = (decodedText) => {
    setScannerOpen(false);
    purchaseBarCode(decodedText);
  };

  //scan the barcode and check DB
  const purchaseBarCode = async (barcodeData) => {
    try {
      const matchedItem = inventory.find(
        (item) => item.barcode === parseInt(barcodeData),
      );

      if (!matchedItem || matchedItem.stock === 0) {
        showToast(
          !matchedItem
            ? "Item Not Found In The Inventory"
            : "No Stock In The Inventory",
          "error",
        );
        return;
      }
      setSelectedItem(matchedItem);
      setIsOpen(true);
    } catch (error) {
      showToast("Failed to add items to POS.", "error");
      console.log(error);
    }
  };

  //insert DB
  const addSales = async (productId, formData) => {
    try {
      const { error } = await supabase.from("POS").insert({
        product_id: productId,
        quantity: formData.quantity,
        name: formData.userName || null,
        email: formData.emailAddr || null,
      });

      if (error) throw error;

      showToast("Purchased Successfully", "success");
      fetchInventoryProduct();
      fetchPOSData(); // Refresh POS data view after adding items
    } catch (error) {
      console.log(error);
    }
  };

  //add to wishlist or reservation

  const insertWishlistItems = async (formData) => {
    try {
      const { error } = await supabase.from("Reserved").insert({
        product_id: selectedItem.id,
        name: formData.userName,
        email: formData.emailAddr,
        quantity: formData.quantity,
      });

      if (error) throw error;
    } catch (error) {
      console.log(error);
    }
  };

  //the shopping cart button
  const purchaseItems = async (formData) => {
    try {
      const matchedItem = inventory.find(
        (item) => item.id === parseInt(selectedItem.id),
      );

      if (formData.orderType === "Reservation" || matchedItem.stock === 0) {
        await insertWishlistItems(formData);
        showToast("Reserved Successfully", "success");
        setIsOpen(false);
        return;
      }

      const { error } = await supabase
        .from("Inventory")
        .update({ stock: selectedItem.stock - formData.quantity })
        .eq("id", selectedItem.id);

      if (error) throw error;

      addSales(selectedItem.id, formData);
      setIsOpen(false);
    } catch (error) {
      console.log(error);
    }
  };

  return (
    <div className="text-font-color min-h-screen font-body relative overflow-hidden select-none">
      <main className="pl-0 lg:pl-[var(--sidebar-width)] ml-5 pt-24 lg:pt-5 px-6 lg:px-8 pb-12 min-h-screen transition-all duration-300">
        <div className="px-4 sm:px-10 pb-40">
          {/* Section Header */}
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-10 sm:mb-14 gap-6 reveal-up">
            <div>
              <h3 className="text-4xl sm:text-6xl text-font-color font-black font-headline tracking-tighter uppercase italic leading-none mb-4 sm:mb-0">
                POINT OF SALES
              </h3>
              <div className="flex flex-wrap items-center gap-2 sm:gap-4 mt-2">
                <p className="text-xs sm:text-sm font-headline font-bold uppercase tracking-[0.15em] sm:tracking-[0.25em] text-font-color">
                  TOTAL STOCKS:{" "}
                  <span className="text-font-color font-bold">
                    {totalProductStock.toLocaleString()}
                  </span>{" "}
                </p>
                <div className="hidden sm:block w-1 h-1 bg-white/20 rounded-full" />
                <p className="text-xs sm:text-sm font-headline font-bold uppercase tracking-[0.15em] sm:tracking-[0.25em] text-font-color">
                  TOTAL ITEMS:{" "}
                  <span className="text-font-color">{totalProducts}</span>
                </p>
              </div>
            </div>

            {activeTab === "Reports" && (
              <div className="relative group">
                <button
                  onClick={exportSalesData}
                  className="flex items-center gap-3 bg-primary-container shadow-lg/30 px-6 py-3 border border-white/5 text-black/90 font-bold text-md uppercase tracking-widest hover:scale-105 transition-all rounded-lg group relative overflow-hidden"
                >
                  <span className="material-symbols-outlined text-lg">
                    download
                  </span>
                  <span>Export Sales</span>
                </button>
              </div>
            )}
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-10 mb-10 overflow-x-auto scrollbar-hide reveal-up border-b border-white/5">
            {["Point of Sales", "Reports"].map((tab) => (
              <button
                key={tab}
                onClick={() => {
                  setActiveTab(tab);
                  setCurrentPage(1);
                }}
                className={`pb-5 text-md font-black uppercase tracking-[0.2em] whitespace-nowrap transition-all relative ${
                  activeTab === tab
                    ? "text-secondary-container opacity-100"
                    : "text-font-color opacity-100 hover:opacity-60"
                }`}
              >
                {tab}
                {activeTab === tab && (
                  <div className="absolute bottom-0 left-0 w-full h-[3px] bg-secondary-container animate-scale-in" />
                )}
              </button>
            ))}
          </div>

          {activeTab === "Point of Sales" ? (
            <>
              {/* Search/Filter Bar */}
              <div className="bg-secondary-container shadow-lg/30 p-4 sm:p-5 rounded-lg mb-10 flex flex-col sm:flex-row items-center gap-4 sm:gap-5 reveal-up">
                <div className="w-full sm:flex-1 flex items-center gap-4 sm:gap-5 border border-primary-container px-4 sm:px-6 h-14 rounded-lg bg-input-field">
                  <span className="material-symbols-outlined text-xl font-light opacity-80 text-white/90">
                    search
                  </span>
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="FILTER BY BRAND, SCALE, OR SKU..."
                    className="flex-1 bg-transparent border-none outline-none text-sm sm:text-md font-headline font-bold tracking-[0.1em] placeholder:opacity-80 text-white/90"
                  />
                </div>
                <button
                  className="w-full sm:w-auto h-14 px-8 bg-primary-container rounded-lg text-sm text-black font-black font-headline uppercase tracking-[0.2em] sm:tracking-[0.3em] hover:scale-105 active:scale-95 transition-all shadow-lg hover:shadow-primary-container/20 flex items-center justify-center gap-3"
                  onClick={() => scannerModal()}
                >
                  <span className="material-symbols-outlined text-xl">
                    barcode_scanner
                  </span>
                  SCAN
                </button>
              </div>

              {/* Product Inventory Table */}
              {loadingInventory ? (
                <div className="bg-secondary-container shadow-lg/30 rounded-lg overflow-x-auto reveal-up scrollbar-hide">
                  <div className="p-6">
                    <TableSkeleton columns={7} rows={5} />
                  </div>
                </div>
              ) : (
                <div className="bg-secondary-container shadow-lg/30 rounded-lg overflow-x-auto reveal-up scrollbar-hide">
                  <table className="w-full text-left border-collapse min-w-[1000px]">
                    <thead>
                      <tr className=" bg-input-field">
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          PRODUCT IMAGE
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          PRODUCT NAME
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          BRAND
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          CATEGORY/SERIES
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          PRICE
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          STOCK
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          ACTIONS
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.02]">
                      {searchedInventory.length > 0 ? (
                        searchedInventory
                          .slice(
                            (currentPage - 1) * itemsPerPage,
                            currentPage * itemsPerPage,
                          )
                          .map((item) => (
                            <tr
                              key={item.id}
                              className="group hover:bg-white/[0.01] transition-all duration-300"
                            >
                              <td className="px-8 py-5">
                                <div className="w-full h-40 bg-black/40 rounded-[1px] overflow-hidden border border-white/5 group-hover:border-primary-container/30 transition-all duration-500 relative">
                                  <Image
                                    src={
                                      item.item_image || "/placeholder-car.png"
                                    }
                                    alt={item.item_name}
                                    className="w-full h-40 object-cover group-hover:scale-110 transition-all duration-700"
                                    width={100}
                                    height={100}
                                    loading="lazy"
                                  />
                                </div>
                              </td>
                              <td className="px-8 py-5 text-center">
                                <p className="text-lg text-white font-bold font-headline uppercase tracking-tight group-hover:text-primary-container transition-colors duration-300">
                                  {item.item_name}
                                </p>
                              </td>
                              <td className="px-8 py-5 text-center">
                                <span className="bg-white/5 border border-white/10 rounded-lg text-white/90 px-2.5 py-1 text-sm font-black tracking-[0.1em]">
                                  {item.brand}
                                </span>
                              </td>
                              <td className="px-8 py-5 text-center">
                                <p className="text-md text-white font-headline uppercase tracking-[0.2em]">
                                  {item.category}
                                </p>
                              </td>
                              <td className="px-8 py-5 text-center">
                                <p className="text-md font-headline font-bold text-primary-container">
                                  ₱{item.price}
                                </p>
                              </td>
                              <td className="px-8 py-5 text-center">
                                <p className="text-md text-white font-headline font-bold">
                                  {item.stock}
                                </p>
                              </td>
                              <td className="px-8 py-5">
                                <div className="flex items-center justify-center gap-3">
                                  <button
                                    className="w-10 h-10 flex items-center justify-center bg-primary-container rounded-lg text-black hover:bg-secondary-container/80 hover:text-white/80 transition-all"
                                    title="Purchase"
                                    onClick={() => confirmItems(item)}
                                  >
                                    <span className="material-symbols-outlined text-lg">
                                      shopping_cart
                                    </span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                      ) : (
                        <tr>
                          <td colSpan="7" className="px-8 py-20 text-center">
                            <div className="flex flex-col items-center gap-4 opacity-80">
                              <span className="material-symbols-outlined text-6xl">
                                search_off
                              </span>
                              <p className="text-xl text-white/90 font-headline font-black uppercase tracking-[0.2em]">
                                Product not available
                              </p>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* Pagination Controls */}
                  <div className="flex items-center justify-center p-8 bg-[#131313]/50 border-t border-white/[0.03]">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() =>
                          setCurrentPage((p) => Math.max(p - 1, 1))
                        }
                        disabled={currentPage === 1}
                        className="w-8 h-8 flex items-center justify-center rounded-lg border border-white/5 text-white/90 hover:bg-white/50 transition-colors disabled:opacity-20"
                      >
                        <span className="material-symbols-outlined text-md">
                          chevron_left
                        </span>
                      </button>
                      <button className="w-8 h-8 flex items-center justify-center bg-primary-container text-black font-black text-md rounded-lg">
                        {currentPage}
                      </button>
                      <button
                        onClick={() =>
                          setCurrentPage((p) =>
                            Math.min(
                              p + 1,
                              Math.ceil(inventory.length / itemsPerPage),
                            ),
                          )
                        }
                        disabled={
                          currentPage >=
                          Math.ceil(inventory.length / itemsPerPage)
                        }
                        className="w-8 h-8 flex items-center justify-center rounded-lg border border-white/5 text-white/90 hover:bg-white/50 hover:text-white transition-colors"
                      >
                        <span className="material-symbols-outlined text-md">
                          chevron_right
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-10 reveal-up">
              {/* DateRangePicker Filter Row */}
              <div className="sticky mt-5 z-30 rounded-lg bg-secondary-container backdrop-blur-xl border-b border-white/5 px-4 sm:px-10 py-5 flex flex-wrap items-center justify-between gap-6 shadow-lg/30">
                <div className="flex items-center gap-3">
                  <span className="material-symbols-outlined text-primary-container text-xl">
                    date_range
                  </span>
                  <p className="text-xs font-headline font-black uppercase tracking-[0.2em] text-white/60">
                    Filter by Date Range
                  </p>
                </div>
                <DateRangePicker
                  date={reportDateRange}
                  setDate={(val) => {
                    setReportDateRange(val);
                    setCurrentPage(1);
                  }}
                />
              </div>

              <div className="flex items-center gap-3 justify-end">
                <label
                  htmlFor="report-type-filter"
                  className="text-xs font-headline font-black uppercase tracking-[0.2em] text-white/60"
                >
                  Filter by Type
                </label>
                <select
                  id="report-type-filter"
                  value={reportTypeFilter}
                  onChange={(event) => {
                    setReportTypeFilter(event.target.value);
                    setCurrentPage(1);
                  }}
                  className="rounded-lg border border-white/10 bg-input-field px-4 py-2 text-sm font-bold uppercase tracking-widest text-white outline-none"
                >
                  <option value="All">All</option>
                  <option value="POS">POS</option>
                  <option value="Reservation">Reservation</option>
                </select>
              </div>

              {/* Dynamic KPI Dashboard View metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="bg-secondary-container shadow-lg/30 p-6 rounded-lg border border-white/5 group hover:scale-105 transition-all">
                  <div className="flex items-center justify-between mb-4">
                    <span className="material-symbols-outlined text-green-400 text-4xl">
                      payments
                    </span>
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/30 bg-white/5 px-2 py-1 rounded-md">
                      {getDateBadge()}
                    </span>
                  </div>
                  <p className="text-white/60 text-[12px] font-black uppercase tracking-[0.2em] mb-1">
                    Sales
                  </p>
                  <p className="text-4xl font-headline font-black text-primary-container italic tracking-tighter">
                    ₱{dynamicSalesTotal.toLocaleString()}
                  </p>
                </div>

                <div className="bg-secondary-container shadow-lg/30 p-6 rounded-lg border border-white/5 group hover:scale-105 transition-all">
                  <div className="flex items-center justify-between mb-4">
                    <span className="material-symbols-outlined text-blue-400 text-4xl">
                      receipt_long
                    </span>
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/30 bg-white/5 px-2 py-1 rounded-md">
                      {getDateBadge()}
                    </span>
                  </div>
                  <p className="text-white/60 text-[12px] font-black uppercase tracking-[0.2em] mb-1">
                    Transactions
                  </p>
                  <p className="text-4xl font-headline font-black text-primary-container italic tracking-tighter">
                    {transaction}
                  </p>
                </div>
              </div>

              {/* Filtered POS Reports View Logs Table */}
              {loadingPos ? (
                <div className="bg-secondary-container shadow-lg/30 rounded-lg overflow-x-auto reveal-up scrollbar-hide">
                  <div className="p-6">
                    <TableSkeleton columns={8} rows={5} />
                  </div>
                </div>
              ) : (
                <div className="bg-secondary-container shadow-lg/30 rounded-lg overflow-x-auto reveal-up scrollbar-hide ">
                  <table className="w-full text-left border-collapse min-w-[1000px] ">
                    <thead className="border-b border-primary-container">
                      <tr className="bg-input-field">
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Product Image
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Product Name
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Brand
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Category/Series
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Type
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Price
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Quantity
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Customer Details
                        </th>
                        <th className="px-8 py-5 text-center text-md font-black font-headline uppercase tracking-[0.3em] text-primary-container">
                          Date Purchase
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.02]">
                      {filteredPosDB.length > 0 ? (
                        filteredPosDB
                          .slice(
                            (currentPage - 1) * itemsPerPage,
                            currentPage * itemsPerPage,
                          )
                          .map((pos) => (
                            <tr
                              key={pos.id}
                              className="group hover:bg-white/[0.01] transition-all duration-300 border-b border-primary-container"
                            >
                              <td className="px-8 py-5">
                                <div className="flex items-center justify-center">
                                  <div className="w-32 h-20 bg-black/40 rounded-lg overflow-hidden border border-white/5 relative group-hover:border-primary-container/30 transition-all duration-500">
                                    <Image
                                      src={
                                        pos.Inventory?.item_image ||
                                        "/placeholder-car.png"
                                      }
                                      alt={pos.Inventory?.item_name || "Image"}
                                      width={100}
                                      height={100}
                                      className="w-full h-full object-cover filter group-hover:scale-110 transition-all duration-700"
                                    />
                                  </div>
                                </div>
                              </td>
                              <td className="px-8 py-5 text-center">
                                <p className="font-bold text-md tracking-tight uppercase text-primary-container">
                                  {pos.Inventory?.item_name}
                                </p>
                              </td>
                              <td className="px-8 py-5 text-center">
                                <span className="inline-block px-2.5 py-1 bg-white/5 border border-white/10 text-sm font-black tracking-[0.1em] text-white/90 rounded-lg uppercase">
                                  {pos.Inventory?.brand}
                                </span>
                              </td>
                              <td className="px-8 py-5 text-center">
                                <p className="text-md text-white font-bold uppercase tracking-[0.2em]">
                                  {pos.Inventory?.category}
                                </p>
                              </td>
                              <td className="px-8 py-5 text-center text-sm font-black text-white/80 uppercase tracking-widest">
                                {pos.type}
                              </td>
                              <td className="px-8 py-5 text-center">
                                <p className="text-2xl text-primary-container">
                                  ₱
                                  {(
                                    pos.Inventory?.price * pos.quantity
                                  ).toLocaleString()}{" "}
                                  <span className="text-sm text-white/80 italic block">
                                    (₱{pos.Inventory?.price} each)
                                  </span>
                                </p>
                              </td>
                              <td className="px-8 py-5 text-center font-black text-md tabular-nums text-white">
                                {pos.quantity}
                              </td>
                              <td className="px-8 py-5 text-center">
                                <p className="font-black text-md text-primary-container tracking-tight uppercase">
                                  {pos.name || "Name not provided"}
                                </p>
                                <p className="font-body text-sm text-white/80 mt-1 tabular-nums italic">
                                  {pos.email || "Email not provided"}
                                </p>
                              </td>
                              <td className="px-8 py-5 text-center text-sm font-black text-white/80 uppercase tracking-widest">
                                {new Date(pos.created_at).toLocaleDateString()}
                              </td>
                            </tr>
                          ))
                      ) : (
                        <tr>
                          <td
                            colSpan="9"
                            className="px-8 py-12 text-center text-white/60 uppercase text-sm tracking-widest font-bold"
                          >
                            No transaction records found for this period.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>

                  {/* Pagination Controls */}
                  <div className="flex items-center justify-center p-8 bg-[#131313]/50 border-t border-white/[0.03]">
                    <div className="flex items-center gap-3">
                      <button
                        onClick={() =>
                          setCurrentPage((p) => Math.max(p - 1, 1))
                        }
                        disabled={currentPage === 1}
                        className="w-8 h-8 flex items-center justify-center rounded-lg border border-white/5 text-white/90 hover:bg-white/50 transition-colors disabled:opacity-20"
                      >
                        <span className="material-symbols-outlined text-md">
                          chevron_left
                        </span>
                      </button>
                      <button className="w-8 h-8 flex items-center justify-center bg-primary-container text-black font-black text-md rounded-lg">
                        {currentPage}
                      </button>
                      <button
                        onClick={() =>
                          setCurrentPage((p) =>
                            Math.min(
                              p + 1,
                              Math.ceil(filteredPosDB.length / itemsPerPage),
                            ),
                          )
                        }
                        disabled={
                          currentPage >=
                          Math.ceil(filteredPosDB.length / itemsPerPage)
                        }
                        className="w-8 h-8 flex items-center justify-center rounded-lg border border-white/5 text-white/90 hover:bg-white/50 hover:text-white transition-colors"
                      >
                        <span className="material-symbols-outlined text-md">
                          chevron_right
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <DynamicToast
        message={toast.message}
        type={toast.type}
        visible={toast.visible}
      />

      {isOpen && selectedItem && (
        <DynamicPOSModal
          isOpen={isOpen}
          isClose={() => setIsOpen(false)}
          selectedItem={selectedItem}
          onPurchase={purchaseItems}
          selectedOrderOption={orderOption}
        />
      )}

      {scannerOpen && (
        <DynamicScanner
          scannerOpen={scannerOpen}
          scannerClose={() => setScannerOpen(false)}
          onScan={handelScannedBarCode}
        />
      )}
    </div>
  );
}
