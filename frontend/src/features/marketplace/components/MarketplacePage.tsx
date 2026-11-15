import { FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Search,
  ShoppingCart,
  Store,
  Truck,
  Plus,
  Package,
  CheckCircle2,
  Clock,
  MapPin,
  X,
  Trash2,
  ArrowRight,
  ShieldCheck,
  Check,
  Ban,
  ChevronDown,
  ChevronUp,
  Phone,
  Mail,
  User as UserIcon,
  PackageCheck,
  DollarSign
} from 'lucide-react';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '@/context/AuthContext';
import { apiClient } from '@/lib/axios';
import { PageTransition } from '@/components/common/PageTransition';
import { AnimatedButton } from '@/components/common/AnimatedButton';
import { AnimatedCounter } from '@/components/common/AnimatedCounter';

type Listing = {
  listing_id?: string;
  id?: string;
  crop_crop_name?: string;
  cropId?: string | number;
  crop_variety?: string;
  listing_variety?: string;
  variety?: string | null;
  listing_expected_price?: number;
  expectedPrice?: number;
  listing_unit?: string;
  unit?: string;
  listing_quantity?: number;
  quantity?: number;
  farmer_district?: string;
  farmer_state?: string;
  locality?: string | null;
  status?: string;
  description?: string;
  imageUrl?: string;
  image_url?: string;
  created_at?: string;
  createdAt?: string;
};

type CartItem = {
  item_id: string;
  item_listing_id: string;
  item_quantity: number;
  listing_expected_price: number;
  crop_crop_name?: string;
  listing_unit: string;
  listing_variety?: string;
};

type Cart = {
  items: CartItem[];
  subtotal?: number;
};

type OrderItem = {
  id?: string;
  orderId?: string;
  listingId?: string;
  productName?: string;
  cropName?: string;
  variety?: string | null;
  unit?: string;
  quantity: number;
  unitPrice: number;
  lineTotal?: number;
};

type Order = {
  id: string;
  orderNumber: string;
  status: string;
  subtotal: number;
  createdAt: string;
  updatedAt?: string;
  fulfilmentMethod?: 'pickup' | 'delivery' | string;
  paymentStatus?: string;
  deliveryAddress?: Record<string, any> | string | null;
  customer?: {
    id: string;
    name: string;
    email: string;
    phoneNumber?: string;
  } | null;
  farmer?: {
    id: string;
    district?: string;
    state?: string;
    village?: string;
  } | null;
  payment?: {
    paymentMethod: string;
    status: string;
  } | null;
  delivery?: {
    method: string;
    status: string;
    address?: Record<string, any> | null;
    trackingReference?: string | null;
  } | null;
  items?: OrderItem[];
};

function formatAddress(addr?: any): string {
  if (!addr) return '';
  if (typeof addr === 'string') {
    try {
      const parsed = JSON.parse(addr);
      if (typeof parsed === 'object') return formatAddress(parsed);
      return addr;
    } catch {
      return addr;
    }
  }
  if (typeof addr === 'object') {
    const parts = [
      addr.street || addr.addressLine1 || addr.address,
      addr.landmark,
      addr.city || addr.district,
      addr.state,
      addr.pincode || addr.zip
    ].filter(Boolean);
    return parts.length ? parts.join(', ') : JSON.stringify(addr);
  }
  return String(addr);
}

function getStatusBadge(status: string) {
  switch (status) {
    case 'PENDING_FARMER_CONFIRMATION':
    case 'PENDING':
      return {
        label: 'Pending Acceptance',
        bg: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
        dot: 'bg-amber-500 animate-pulse'
      };
    case 'ACCEPTED':
    case 'CONFIRMED':
      return {
        label: 'Accepted & Preparing',
        bg: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
        dot: 'bg-blue-500'
      };
    case 'PROCESSING':
      return {
        label: 'Processing / Packing',
        bg: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20',
        dot: 'bg-indigo-500'
      };
    case 'READY_FOR_PICKUP':
      return {
        label: 'Ready for Pickup',
        bg: 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20',
        dot: 'bg-purple-500'
      };
    case 'DISPATCHED':
      return {
        label: 'Dispatched / In Transit',
        bg: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20',
        dot: 'bg-orange-500'
      };
    case 'DELIVERED':
      return {
        label: 'Delivered',
        bg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
        dot: 'bg-emerald-500'
      };
    case 'COMPLETED':
      return {
        label: 'Completed & Settled',
        bg: 'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20',
        dot: 'bg-green-500'
      };
    case 'REJECTED':
      return {
        label: 'Declined by Farmer',
        bg: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20',
        dot: 'bg-red-500'
      };
    case 'CANCELLED':
      return {
        label: 'Cancelled',
        bg: 'bg-gray-500/10 text-gray-600 dark:text-gray-400 border-gray-500/20',
        dot: 'bg-gray-500'
      };
    default:
      return {
        label: (status || 'STATUS').replace(/_/g, ' '),
        bg: 'bg-surface text-text-secondary border-border',
        dot: 'bg-text-secondary'
      };
  }
}

const CATEGORIES = [
  'All Produce',
  'Vegetables',
  'Fruits',
  'Grains & Cereals',
  'Pulses',
  'Spices',
  'Cash Crops'
];

const CROP_IMAGES: Record<string, string> = {
  tomato: 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?auto=format&fit=crop&w=600&q=80',
  onion: 'https://images.unsplash.com/photo-1508747703725-719777637510?auto=format&fit=crop&w=600&q=80',
  potato: 'https://images.unsplash.com/photo-1518977676601-b53f82aba655?auto=format&fit=crop&w=600&q=80',
  paddy: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=600&q=80',
  rice: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=600&q=80',
  wheat: 'https://images.unsplash.com/photo-1574323347407-f5e1ad6d020b?auto=format&fit=crop&w=600&q=80',
  maize: 'https://images.unsplash.com/photo-1551754655-cd27e38d2076?auto=format&fit=crop&w=600&q=80',
  corn: 'https://images.unsplash.com/photo-1551754655-cd27e38d2076?auto=format&fit=crop&w=600&q=80',
  sugarcane: 'https://images.unsplash.com/photo-1596785236251-71fa49ac6760?auto=format&fit=crop&w=600&q=80',
  mango: 'https://images.unsplash.com/photo-1553279768-865429fa0078?auto=format&fit=crop&w=600&q=80',
  chilli: 'https://images.unsplash.com/photo-1563227812-0ea4c22e6cc8?auto=format&fit=crop&w=600&q=80',
  chili: 'https://images.unsplash.com/photo-1563227812-0ea4c22e6cc8?auto=format&fit=crop&w=600&q=80',
  cotton: 'https://images.unsplash.com/photo-1606041008023-472dfb5e530f?auto=format&fit=crop&w=600&q=80',
  vegetable: 'https://images.unsplash.com/photo-1610348725531-843dff563e2c?auto=format&fit=crop&w=600&q=80',
  fruit: 'https://images.unsplash.com/photo-1619566636858-adf3ef46400b?auto=format&fit=crop&w=600&q=80',
  default: 'https://images.unsplash.com/photo-1500937386664-56d1dfef3854?auto=format&fit=crop&w=600&q=80'
};

function getCropImage(name?: string, variety?: string, directImage?: string) {
  if (directImage && directImage.startsWith('http')) return directImage;
  const key = `${name || ''} ${variety || ''}`.toLowerCase();
  for (const [k, url] of Object.entries(CROP_IMAGES)) {
    if (key.includes(k)) return url;
  }
  return CROP_IMAGES.default;
}

export function MarketplacePage() {
  const { user } = useAuth();
  const isFarmer = user?.role === 'farmer';
  const isAdmin = user?.role === 'admin';

  // Navigation tab for the dual experience:
  // default to 'browse' for buyers, or 'seller' for farmers
  const [activeTab, setActiveTab] = useState<'browse' | 'orders' | 'seller' | 'admin'>(
    isFarmer ? 'seller' : 'browse'
  );

  const [listings, setListings] = useState<Listing[]>([]);
  const [cart, setCart] = useState<Cart>({ items: [] });
  const [orders, setOrders] = useState<Order[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All Produce');
  const [loading, setLoading] = useState(true);
  const [cartOpen, setCartOpen] = useState(false);
  const [quantity, setQuantity] = useState<Record<string, number>>({});
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [fulfilmentMethod, setFulfilmentMethod] = useState<'pickup' | 'delivery'>('pickup');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  // Seller Form State
  const [showAddForm, setShowAddForm] = useState(false);
  const [form, setForm] = useState({
    cropId: '1',
    quantity: '50',
    unit: 'kg',
    expectedPrice: '45',
    variety: 'Hybrid F1',
    description: 'Fresh farm harvest, natural cultivation with zero storage chemical spray.'
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const listingEndpoint =
        activeTab === 'seller' && isFarmer
          ? '/marketplace/farmer/listings'
          : '/marketplace/listings';

      const listingResponse = await apiClient.get(listingEndpoint, {
        params: { search: search || undefined }
      });
      setListings(Array.isArray(listingResponse.data) ? listingResponse.data : []);

      if (isFarmer) {
        const farmerOrdersRes = await apiClient.get('/marketplace/farmer/orders');
        setOrders(Array.isArray(farmerOrdersRes.data) ? farmerOrdersRes.data : []);
      } else if (isAdmin) {
        const adminOrdersRes = await apiClient.get('/marketplace/admin/orders');
        setOrders(Array.isArray(adminOrdersRes.data) ? adminOrdersRes.data : []);
      } else {
        const [cartRes, ordersRes] = await Promise.allSettled([
          apiClient.get('/marketplace/cart'),
          apiClient.get('/marketplace/orders')
        ]);
        if (cartRes.status === 'fulfilled') {
          setCart(cartRes.value.data || { items: [] });
        }
        if (ordersRes.status === 'fulfilled') {
          setOrders(Array.isArray(ordersRes.value.data) ? ordersRes.value.data : []);
        }
      }
    } catch {
      toast.error('Unable to sync marketplace data');
    } finally {
      setLoading(false);
    }
  }, [activeTab, isAdmin, isFarmer, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const addToCart = async (listingId: string) => {
    const qty = quantity[listingId] || 1;
    try {
      const response = await apiClient.post('/marketplace/cart/items', {
        listingId,
        quantity: qty
      });
      setCart(response.data || { items: [] });
      toast.success(`Added ${qty} item(s) to your cart`);
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not add produce to cart');
    }
  };

  const removeCartItem = async (itemId: string) => {
    try {
      await apiClient.delete(`/marketplace/cart/items/${itemId}`);
      setCart((prev) => ({
        ...prev,
        items: prev.items.filter((i) => i.item_id !== itemId)
      }));
      toast.success('Item removed from cart');
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not remove item');
    }
  };

  const createListing = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await apiClient.post('/marketplace/farmer/listings', {
        cropId: Number(form.cropId) || 1,
        quantity: Number(form.quantity),
        expectedPrice: Number(form.expectedPrice),
        unit: form.unit,
        variety: form.variety,
        description: form.description
      });
      toast.success('Produce listing published successfully');
      setShowAddForm(false);
      setForm({
        cropId: '1',
        quantity: '50',
        unit: 'kg',
        expectedPrice: '45',
        variety: '',
        description: ''
      });
      await load();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Could not publish produce listing');
    }
  };

  const checkout = async () => {
    setCheckoutLoading(true);
    try {
      const { data: order } = await apiClient.post('/marketplace/checkout', {
        idempotencyKey: crypto.randomUUID(),
        fulfilmentMethod,
        deliveryAddress: fulfilmentMethod === 'delivery' ? deliveryAddress : undefined
      });

      // Confirm offline / cash settlement
      await apiClient.post(`/marketplace/orders/${order.id}/payment`, {
        paymentMethod: 'cash_on_delivery'
      });

      setCart({ items: [] });
      setCartOpen(false);
      toast.success(`Order ${order.orderNumber || ''} placed successfully!`);
      setActiveTab('orders');
      await load();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Checkout failed. Please try again.');
    } finally {
      setCheckoutLoading(false);
    }
  };

  const updateOrderStatus = async (orderId: string, status: string) => {
    setUpdatingOrderId(orderId);
    try {
      await apiClient.patch(`/marketplace/farmer/orders/${orderId}/status`, { status });
      toast.success(`Order status updated to ${status.replace(/_/g, ' ')}`);
      await load();
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to update order status');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  // Cart total calculations
  const cartItemsCount = cart.items?.length || 0;
  const cartSubtotal = cart.items?.reduce(
    (sum, item) => sum + (Number(item.listing_expected_price) || 0) * (Number(item.item_quantity) || 1),
    0
  ) || 0;

  // Filter listings by category or search
  const filteredListings = listings.filter((item) => {
    const cropName = item.crop_crop_name || `Crop ${item.cropId || ''}`;
    const variety = item.listing_variety || item.variety || '';
    const matchesSearch =
      cropName.toLowerCase().includes(search.toLowerCase()) ||
      variety.toLowerCase().includes(search.toLowerCase()) ||
      (item.farmer_district || '').toLowerCase().includes(search.toLowerCase());

    if (!matchesSearch) return false;
    if (category === 'All Produce') return true;
    return cropName.toLowerCase().includes(category.toLowerCase().split(' ')[0]);
  });

  return (
    <PageTransition className="space-y-8 pb-16">
      {/* --- Header & Dual Experience Tabs --- */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/80 pb-6">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="flex h-2 w-2 rounded-full bg-primary animate-pulse" />
            <p className="text-xs font-bold uppercase tracking-wider text-primary">
              AgriSense Direct Produce Exchange
            </p>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-text-primary">
            {activeTab === 'seller'
              ? 'Farmer Seller Hub'
              : activeTab === 'orders'
              ? 'My Orders & Deliveries'
              : activeTab === 'admin'
              ? 'Marketplace Administration'
              : 'Direct Farm-to-Consumer Market'}
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            {activeTab === 'seller'
              ? 'Publish harvests, manage live inventory, and confirm direct buyer orders.'
              : 'Fresh, verified produce sourced directly from registered regional farms.'}
          </p>
        </div>

        {/* Tab Controls & Cart Pill */}
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex p-1 rounded-xl bg-surface border border-border/80 shadow-sm">
            <button
              onClick={() => setActiveTab('browse')}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all ${
                activeTab === 'browse'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              Browse Produce
            </button>
            <button
              onClick={() => setActiveTab('orders')}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all ${
                activeTab === 'orders'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              Orders
            </button>
            {(isFarmer || isAdmin) && (
              <button
                onClick={() => setActiveTab('seller')}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all ${
                  activeTab === 'seller'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                Seller Hub
              </button>
            )}
            {isAdmin && (
              <button
                onClick={() => setActiveTab('admin')}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-lg transition-all ${
                  activeTab === 'admin'
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                Admin
              </button>
            )}
          </div>

          {/* Cart Trigger Pill */}
          {activeTab !== 'seller' && (
            <button
              onClick={() => setCartOpen(true)}
              className="relative flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2 text-sm font-bold text-primary hover:bg-primary/20 transition-all shadow-sm shadow-primary/10"
            >
              <ShoppingCart className="h-4 w-4" />
              <span>Cart</span>
              {cartItemsCount > 0 && (
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] font-black text-primary-foreground shadow-sm">
                  {cartItemsCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: BROWSE PRODUCE (BUYER EXPERIENCE)                                  */}
      {/* ========================================================================= */}
      {activeTab === 'browse' && (
        <div className="space-y-6">
          {/* Search & Category Filter Bar */}
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
            {/* Search Input */}
            <div className="relative flex-1 max-w-lg">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-text-secondary" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search crop, variety, or district (e.g. Tomato, Kolar, Rice)..."
                className="w-full rounded-xl border border-border/80 bg-surface/90 py-2.5 pl-10 pr-4 text-sm text-text-primary placeholder:text-text-secondary/60 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all shadow-sm"
              />
              {search && (
                <button
                  onClick={() => setSearch('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary hover:text-text-primary"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2 lg:pb-0 custom-scrollbar">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategory(cat)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg shrink-0 transition-all ${
                    category === cat
                      ? 'bg-primary text-primary-foreground shadow-sm shadow-primary/20'
                      : 'bg-surface border border-border/70 text-text-secondary hover:text-text-primary hover:border-border'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Produce Listings Grid */}
          {loading ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  className="h-80 rounded-2xl border border-border/60 bg-surface/60 animate-pulse p-4"
                />
              ))}
            </div>
          ) : filteredListings.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/80 bg-surface/40 py-16 px-4 text-center">
              <Package className="h-12 w-12 text-text-secondary/60 mb-3" />
              <h3 className="text-lg font-bold text-text-primary mb-1">No produce listings found</h3>
              <p className="text-sm text-text-secondary max-w-sm mb-4">
                No active farm listings match your search criteria. Try a different query or switch categories.
              </p>
              <AnimatedButton variant="outline" size="sm" onClick={() => { setSearch(''); setCategory('All Produce'); }}>
                Reset Filters
              </AnimatedButton>
            </div>
          ) : (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {filteredListings.map((item) => {
                const id = item.listing_id || item.id || '';
                const cropName = item.crop_crop_name || `Crop ${item.cropId || id}`;
                const variety = item.listing_variety || item.variety || 'A-Grade Fresh';
                const price = Number(item.listing_expected_price ?? item.expectedPrice ?? 0);
                const unit = item.listing_unit || item.unit || 'kg';
                const available = Number(item.listing_quantity ?? item.quantity ?? 0);
                const district = item.farmer_district || item.locality || 'Regional Farm';
                const img = getCropImage(cropName, variety, item.imageUrl || item.image_url);
                const qty = quantity[id] || 1;

                return (
                  <motion.article
                    key={id}
                    layout
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35 }}
                    className="group rounded-2xl border border-border/80 bg-surface/90 backdrop-blur-xl overflow-hidden shadow-sm hover:border-primary/40 hover:shadow-xl transition-all duration-300 flex flex-col justify-between"
                  >
                    {/* Produce Image with Crop Tag */}
                    <div className="relative h-48 w-full overflow-hidden bg-surface">
                      <img
                        src={img}
                        alt={cropName}
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                        onError={(e) => { e.currentTarget.src = CROP_IMAGES.default; }}
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />

                      {/* Location Badge */}
                      <span className="absolute top-3 left-3 flex items-center gap-1 rounded-full bg-surface/90 backdrop-blur-md px-2.5 py-1 text-[11px] font-bold text-text-primary shadow-sm border border-border/60">
                        <MapPin className="h-3 w-3 text-primary" />
                        {district}
                      </span>

                      {/* Fresh Harvest Badge */}
                      <span className="absolute top-3 right-3 flex items-center gap-1 rounded-full bg-primary/90 text-primary-foreground backdrop-blur-md px-2.5 py-1 text-[11px] font-bold shadow-sm">
                        <ShieldCheck className="h-3 w-3" />
                        Direct
                      </span>

                      {/* Title overlay */}
                      <div className="absolute bottom-3 left-3 right-3 text-white">
                        <h3 className="text-xl font-extrabold tracking-tight drop-shadow-md">
                          {cropName}
                        </h3>
                        <p className="text-xs text-white/90 drop-shadow-sm font-medium">
                          {variety}
                        </p>
                      </div>
                    </div>

                    {/* Card Content */}
                    <div className="p-4 flex-1 flex flex-col justify-between space-y-4">
                      {/* Price and Stock */}
                      <div className="flex items-baseline justify-between">
                        <div>
                          <span className="text-2xl font-black text-text-primary">
                            ₹{price}
                          </span>
                          <span className="text-xs font-semibold text-text-secondary ml-1">
                            / {unit}
                          </span>
                        </div>
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-full border ${
                            available > 0
                              ? 'bg-primary/10 border-primary/30 text-primary'
                              : 'bg-destructive/10 border-destructive/30 text-destructive'
                          }`}
                        >
                          {available > 0 ? `${available} ${unit} in stock` : 'Sold out'}
                        </span>
                      </div>

                      {/* Quantity Stepper & Add to Cart */}
                      {available > 0 ? (
                        <div className="flex items-center gap-2 pt-2 border-t border-border/60">
                          <div className="flex items-center rounded-xl border border-border bg-surface shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setQuantity((prev) => ({
                                  ...prev,
                                  [id]: Math.max(1, (prev[id] || 1) - 1)
                                }))
                              }
                              className="px-2.5 py-1.5 text-xs font-bold text-text-secondary hover:text-text-primary"
                            >
                              -
                            </button>
                            <span className="w-8 text-center text-xs font-bold text-text-primary">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setQuantity((prev) => ({
                                  ...prev,
                                  [id]: Math.min(available, (prev[id] || 1) + 1)
                                }))
                              }
                              className="px-2.5 py-1.5 text-xs font-bold text-text-secondary hover:text-text-primary"
                            >
                              +
                            </button>
                          </div>

                          <AnimatedButton
                            variant="primary"
                            size="sm"
                            onClick={() => addToCart(id)}
                            className="flex-1"
                            icon={<ShoppingCart className="h-3.5 w-3.5" />}
                          >
                            Add to Cart
                          </AnimatedButton>
                        </div>
                      ) : (
                        <p className="text-xs text-text-secondary text-center py-2">
                          Temporarily unavailable from farm
                        </p>
                      )}
                    </div>
                  </motion.article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: SELLER PORTAL (FARMER EXPERIENCE)                                  */}
      {/* ========================================================================= */}
      {activeTab === 'seller' && (
        <div className="space-y-8">
          {/* Seller KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-border/80 bg-surface/90 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                  Active Listings
                </span>
                <Store className="h-5 w-5 text-primary" />
              </div>
              <h3 className="text-3xl font-extrabold text-text-primary">
                {listings.filter((l) => l.status !== 'inactive').length}
              </h3>
              <p className="text-xs text-text-secondary mt-1">Live on Direct Marketplace</p>
            </div>

            <div className="rounded-2xl border border-border/80 bg-surface/90 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                  Total Inventory
                </span>
                <Package className="h-5 w-5 text-secondary" />
              </div>
              <h3 className="text-3xl font-extrabold text-text-primary">
                <AnimatedCounter
                  value={listings.reduce(
                    (sum, l) => sum + (Number(l.listing_quantity ?? l.quantity) || 0),
                    0
                  )}
                />
              </h3>
              <p className="text-xs text-text-secondary mt-1">Aggregated Units in Stock</p>
            </div>

            <div className="rounded-2xl border border-border/80 bg-surface/90 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                  Incoming Orders
                </span>
                <Clock className="h-5 w-5 text-warning" />
              </div>
              <h3 className="text-3xl font-extrabold text-text-primary">
                {orders.filter((o) => o.status === 'PENDING_FARMER_CONFIRMATION').length}
              </h3>
              <p className="text-xs text-text-secondary mt-1">Awaiting your confirmation</p>
            </div>

            <div className="rounded-2xl border border-border/80 bg-surface/90 p-5 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                  Fulfilled Orders
                </span>
                <CheckCircle2 className="h-5 w-5 text-success" />
              </div>
              <h3 className="text-3xl font-extrabold text-text-primary">
                {orders.filter((o) => o.status === 'DELIVERED' || o.status === 'COMPLETED').length}
              </h3>
              <p className="text-xs text-text-secondary mt-1">Successfully Delivered</p>
            </div>
          </div>

          {/* Action Header with Publish Produce Button */}
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-text-primary">Your Farm Inventory</h2>
              <p className="text-xs text-text-secondary">Update quantities or pause listings instantly</p>
            </div>
            <AnimatedButton
              variant="primary"
              onClick={() => setShowAddForm(!showAddForm)}
              icon={showAddForm ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            >
              {showAddForm ? 'Close Form' : 'Publish New Produce'}
            </AnimatedButton>
          </div>

          {/* Expandable Publish Listing Form */}
          <AnimatePresence>
            {showAddForm && (
              <motion.form
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                onSubmit={createListing}
                className="overflow-hidden rounded-2xl border border-primary/40 bg-surface/95 p-6 shadow-xl space-y-4"
              >
                <div className="border-b border-border/60 pb-3">
                  <h3 className="text-base font-bold text-text-primary flex items-center gap-2">
                    <Store className="h-4 w-4 text-primary" /> Direct Producer Listing Details
                  </h3>
                  <p className="text-xs text-text-secondary">
                    Provide accurate harvest estimates and fair mandi prices for buyers.
                  </p>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  <div>
                    <label className="text-xs font-semibold text-text-secondary block mb-1">
                      Crop Type ID
                    </label>
                    <input
                      required
                      type="number"
                      placeholder="Crop ID (e.g. 1)"
                      value={form.cropId}
                      onChange={(e) => setForm({ ...form, cropId: e.target.value })}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-text-secondary block mb-1">
                      Variety / Hybrid
                    </label>
                    <input
                      placeholder="e.g. Sona Masoori, Hybrid F1"
                      value={form.variety}
                      onChange={(e) => setForm({ ...form, variety: e.target.value })}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-text-secondary block mb-1">
                      Available Quantity
                    </label>
                    <input
                      required
                      type="number"
                      min="1"
                      placeholder="e.g. 100"
                      value={form.quantity}
                      onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-text-secondary block mb-1">
                      Unit of Measure
                    </label>
                    <select
                      value={form.unit}
                      onChange={(e) => setForm({ ...form, unit: e.target.value })}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                    >
                      <option value="kg">Kilograms (kg)</option>
                      <option value="quintal">Quintals (100 kg)</option>
                      <option value="tonne">Tonnes</option>
                      <option value="crate">Crates</option>
                      <option value="bag">Bags</option>
                      <option value="box">Boxes</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-text-secondary block mb-1">
                      Expected Price (₹ / unit)
                    </label>
                    <input
                      required
                      type="number"
                      min="1"
                      placeholder="e.g. 45"
                      value={form.expectedPrice}
                      onChange={(e) => setForm({ ...form, expectedPrice: e.target.value })}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-text-secondary block mb-1">
                      Harvest Description
                    </label>
                    <input
                      placeholder="e.g. Naturally grown, fresh morning harvest"
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                      className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:border-primary focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <AnimatedButton
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setShowAddForm(false)}
                  >
                    Cancel
                  </AnimatedButton>
                  <AnimatedButton type="submit" variant="primary" size="sm">
                    Publish to Marketplace
                  </AnimatedButton>
                </div>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Farmer Listings Table / Grid */}
          <div className="rounded-2xl border border-border/80 bg-surface/90 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-border/70 flex items-center justify-between">
              <h3 className="text-sm font-bold text-text-primary">Live Published Listings</h3>
              <span className="text-xs text-text-secondary">{listings.length} total</span>
            </div>
            {listings.length === 0 ? (
              <div className="p-10 text-center text-text-secondary text-sm">
                You have not published any produce listings yet. Click "Publish New Produce" to get started.
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {listings.map((l) => {
                  const id = l.listing_id || l.id || '';
                  const cropName = l.crop_crop_name || `Crop ${l.cropId || id}`;
                  const variety = l.listing_variety || l.variety || 'Natural';
                  const available = Number(l.listing_quantity ?? l.quantity ?? 0);
                  const price = Number(l.listing_expected_price ?? l.expectedPrice ?? 0);
                  const unit = l.listing_unit || l.unit || 'kg';
                  const isInactive = l.status === 'inactive';

                  return (
                    <div
                      key={id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-hover/50 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={getCropImage(cropName, variety, l.imageUrl || l.image_url)}
                          alt={cropName}
                          className="h-12 w-12 rounded-xl object-cover border border-border"
                          onError={(e) => { e.currentTarget.src = CROP_IMAGES.default; }}
                        />
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-text-primary text-sm">{cropName}</h4>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                isInactive
                                  ? 'bg-muted text-text-secondary'
                                  : 'bg-primary/10 text-primary border border-primary/20'
                              }`}
                            >
                              {isInactive ? 'Paused' : 'Active'}
                            </span>
                          </div>
                          <p className="text-xs text-text-secondary">
                            {variety} · ₹{price} / {unit}
                          </p>
                        </div>
                      </div>

                      {/* Controls */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-text-primary px-3 py-1 rounded-lg bg-surface border border-border">
                          {available} {unit} left
                        </span>

                        {/* Quick +10 adjustment */}
                        <button
                          onClick={async () => {
                            await apiClient.post(`/marketplace/farmer/listings/${id}/inventory`, {
                              quantityDelta: 10,
                              reason: 'manual_harvest_addition'
                            });
                            toast.success(`Added +10 ${unit} to stock`);
                            await load();
                          }}
                          className="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-semibold text-text-primary hover:border-primary/50 transition-colors"
                        >
                          +10 {unit}
                        </button>

                        {/* Pause / Reactivate toggle */}
                        <button
                          onClick={async () => {
                            const nextStatus = isInactive ? 'active' : 'inactive';
                            await apiClient.patch(`/marketplace/farmer/listings/${id}/status`, {
                              status: nextStatus
                            });
                            toast.success(`Listing marked as ${nextStatus}`);
                            await load();
                          }}
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                            isInactive
                              ? 'bg-primary text-primary-foreground'
                              : 'border border-border hover:bg-destructive/10 hover:text-destructive'
                          }`}
                        >
                          {isInactive ? 'Reactivate' : 'Pause'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Incoming Farmer Orders */}
          <div className="rounded-2xl border border-border/80 bg-surface/90 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-border/70 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-text-primary">Incoming Customer Orders</h3>
                <p className="text-xs text-text-secondary">Review orders placed directly with your farm</p>
              </div>
              <span className="text-xs font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                {orders.length} orders
              </span>
            </div>

            {orders.length === 0 ? (
              <div className="p-10 text-center text-text-secondary text-sm">
                No orders received yet. Active listings will appear here when buyers purchase.
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {orders.map((o) => {
                  const badge = getStatusBadge(o.status);
                  const isExpanded = expandedOrderId === o.id;
                  const isUpdating = updatingOrderId === o.id;
                  const itemCount = o.items?.length || 0;

                  return (
                    <div key={o.id} className="p-4 sm:p-5 transition-colors hover:bg-surface/50">
                      {/* Summary Row */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-mono font-bold text-text-primary bg-surface border border-border px-2 py-0.5 rounded">
                              #{o.orderNumber || o.id.slice(0, 8)}
                            </span>
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${badge.bg}`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                              {badge.label}
                            </span>
                            <span className="text-[11px] font-semibold text-text-secondary bg-surface/80 border border-border/60 px-2 py-0.5 rounded-full">
                              {o.fulfilmentMethod === 'delivery' ? '🚚 Delivery' : '🏪 Farm Pickup'}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-secondary">
                            <span>Placed: {new Date(o.createdAt).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                            <span>•</span>
                            <span>Buyer: <strong className="text-text-primary">{o.customer?.name || 'Customer'}</strong></span>
                            {o.customer?.phoneNumber && (
                              <>
                                <span>•</span>
                                <a href={`tel:${o.customer.phoneNumber}`} className="text-primary hover:underline font-medium inline-flex items-center gap-1">
                                  <Phone className="h-3 w-3" /> {o.customer.phoneNumber}
                                </a>
                              </>
                            )}
                            <span>•</span>
                            <span>{itemCount} produce item{itemCount === 1 ? '' : 's'}</span>
                          </div>
                        </div>

                        {/* Price & Action Buttons */}
                        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-3 pt-2 lg:pt-0 border-t lg:border-t-0 border-border/40">
                          <div className="text-left lg:text-right mr-2">
                            <div className="text-xs text-text-secondary">Total Amount</div>
                            <div className="text-base font-black text-text-primary font-mono">
                              ₹{Number(o.subtotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </div>
                          </div>

                          {/* Quick State Transition Actions */}
                          <div className="flex items-center gap-2">
                            {(o.status === 'PENDING_FARMER_CONFIRMATION' || o.status === 'PENDING') && (
                              <>
                                <button
                                  disabled={isUpdating}
                                  onClick={() => void updateOrderStatus(o.id, 'ACCEPTED')}
                                  className="flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
                                >
                                  <Check className="h-3.5 w-3.5" /> Accept Order
                                </button>
                                <button
                                  disabled={isUpdating}
                                  onClick={() => void updateOrderStatus(o.id, 'REJECTED')}
                                  className="flex items-center gap-1 rounded-lg border border-red-300 dark:border-red-900/40 px-3 py-1.5 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-500/10 transition disabled:opacity-50"
                                >
                                  <Ban className="h-3.5 w-3.5" /> Decline
                                </button>
                              </>
                            )}

                            {(o.status === 'ACCEPTED' || o.status === 'CONFIRMED') && (
                              <>
                                {o.fulfilmentMethod === 'delivery' ? (
                                  <button
                                    disabled={isUpdating}
                                    onClick={() => void updateOrderStatus(o.id, 'DISPATCHED')}
                                    className="flex items-center gap-1 rounded-lg bg-orange-600 hover:bg-orange-700 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
                                  >
                                    <Truck className="h-3.5 w-3.5" /> Mark Dispatched
                                  </button>
                                ) : (
                                  <button
                                    disabled={isUpdating}
                                    onClick={() => void updateOrderStatus(o.id, 'READY_FOR_PICKUP')}
                                    className="flex items-center gap-1 rounded-lg bg-purple-600 hover:bg-purple-700 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
                                  >
                                    <PackageCheck className="h-3.5 w-3.5" /> Ready for Pickup
                                  </button>
                                )}
                                <button
                                  disabled={isUpdating}
                                  onClick={() => void updateOrderStatus(o.id, 'DELIVERED')}
                                  className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary hover:bg-hover transition disabled:opacity-50"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Delivered
                                </button>
                              </>
                            )}

                            {o.status === 'READY_FOR_PICKUP' && (
                              <button
                                disabled={isUpdating}
                                onClick={() => void updateOrderStatus(o.id, 'COMPLETED')}
                                className="flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Handed Over & Complete
                              </button>
                            )}

                            {o.status === 'DISPATCHED' && (
                              <button
                                disabled={isUpdating}
                                onClick={() => void updateOrderStatus(o.id, 'DELIVERED')}
                                className="flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Mark Delivered
                              </button>
                            )}

                            {o.status === 'DELIVERED' && (
                              <button
                                disabled={isUpdating}
                                onClick={() => void updateOrderStatus(o.id, 'COMPLETED')}
                                className="flex items-center gap-1 rounded-lg bg-primary hover:bg-primary/90 px-3 py-1.5 text-xs font-bold text-primary-foreground shadow-sm transition disabled:opacity-50"
                              >
                                <Check className="h-3.5 w-3.5" /> Complete Order
                              </button>
                            )}

                            {/* View / Hide Details Toggle */}
                            <button
                              onClick={() => setExpandedOrderId(isExpanded ? null : o.id)}
                              className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-text-secondary hover:text-text-primary hover:bg-hover transition"
                            >
                              <span>{isExpanded ? 'Hide' : 'View Details'}</span>
                              {isExpanded ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Expandable Order Details Panel */}
                      <AnimatePresence>
                        {isExpanded && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="mt-4 pt-4 border-t border-border/60 space-y-4 overflow-hidden"
                          >
                            {/* Produce Items Breakdown Table */}
                            <div className="bg-surface/60 rounded-xl border border-border/70 p-4 space-y-3">
                              <div className="flex items-center justify-between">
                                <h4 className="text-xs font-bold uppercase tracking-wider text-text-secondary flex items-center gap-1.5">
                                  <Package className="h-3.5 w-3.5 text-primary" />
                                  Ordered Produce Items ({itemCount})
                                </h4>
                              </div>

                              {(!o.items || o.items.length === 0) ? (
                                <p className="text-xs text-text-secondary italic">Standard harvest basket order</p>
                              ) : (
                                <div className="divide-y divide-border/40">
                                  {o.items.map((item, idx) => (
                                    <div key={item.id || idx} className="py-2.5 flex items-center justify-between text-xs">
                                      <div>
                                        <p className="font-bold text-text-primary text-sm">
                                          {item.productName || item.cropName || 'Fresh Farm Harvest'}
                                        </p>
                                        {item.variety && (
                                          <p className="text-[11px] text-text-secondary">
                                            Variety: <span className="font-medium text-text-primary">{item.variety}</span>
                                          </p>
                                        )}
                                        <p className="text-[11px] text-text-secondary">
                                          Quantity: <span className="font-semibold text-text-primary">{item.quantity} {item.unit || 'kg'}</span> @ ₹{Number(item.unitPrice).toFixed(2)}/{item.unit || 'kg'}
                                        </p>
                                      </div>
                                      <div className="text-right">
                                        <span className="font-mono font-bold text-sm text-text-primary">
                                          ₹{Number(item.lineTotal || (item.quantity * item.unitPrice)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Customer, Delivery & Payment Triad */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                              {/* Customer Contact */}
                              <div className="rounded-xl border border-border/70 bg-surface/60 p-3.5 space-y-2">
                                <h5 className="text-[11px] font-bold uppercase tracking-wider text-text-secondary flex items-center gap-1.5">
                                  <UserIcon className="h-3.5 w-3.5 text-primary" /> Customer Details
                                </h5>
                                <div className="text-xs space-y-1.5">
                                  <p className="font-bold text-text-primary text-sm">{o.customer?.name || 'Registered Customer'}</p>
                                  {o.customer?.phoneNumber ? (
                                    <a
                                      href={`tel:${o.customer.phoneNumber}`}
                                      className="flex items-center gap-1.5 font-semibold text-primary hover:underline"
                                    >
                                      <Phone className="h-3 w-3" />
                                      {o.customer.phoneNumber}
                                    </a>
                                  ) : (
                                    <p className="text-text-secondary italic text-[11px]">Phone number not provided</p>
                                  )}
                                  {o.customer?.email && (
                                    <a
                                      href={`mailto:${o.customer.email}`}
                                      className="flex items-center gap-1.5 text-text-secondary hover:text-text-primary hover:underline text-[11px]"
                                    >
                                      <Mail className="h-3 w-3" />
                                      {o.customer.email}
                                    </a>
                                  )}
                                </div>
                              </div>

                              {/* Fulfillment & Delivery Address */}
                              <div className="rounded-xl border border-border/70 bg-surface/60 p-3.5 space-y-2">
                                <h5 className="text-[11px] font-bold uppercase tracking-wider text-text-secondary flex items-center gap-1.5">
                                  {o.fulfilmentMethod === 'delivery' ? (
                                    <Truck className="h-3.5 w-3.5 text-orange-500" />
                                  ) : (
                                    <Store className="h-3.5 w-3.5 text-indigo-500" />
                                  )}
                                  Fulfillment Mode
                                </h5>
                                <div className="text-xs space-y-1.5">
                                  <span className="inline-block px-2 py-0.5 rounded-md font-bold text-[10px] uppercase tracking-wide bg-surface border border-border">
                                    {o.fulfilmentMethod === 'delivery' ? 'Direct Farm Delivery' : 'Farm Gate Pickup'}
                                  </span>
                                  {o.fulfilmentMethod === 'delivery' ? (
                                    <p className="text-text-secondary leading-relaxed text-[11px]">
                                      {formatAddress(o.deliveryAddress || o.delivery?.address) || 'Customer delivery address pending'}
                                    </p>
                                  ) : (
                                    <p className="text-text-secondary text-[11px] leading-relaxed">
                                      Customer will pick up produce directly at your farm location.
                                    </p>
                                  )}
                                </div>
                              </div>

                              {/* Payment & Settlement */}
                              <div className="rounded-xl border border-border/70 bg-surface/60 p-3.5 space-y-2">
                                <h5 className="text-[11px] font-bold uppercase tracking-wider text-text-secondary flex items-center gap-1.5">
                                  <DollarSign className="h-3.5 w-3.5 text-emerald-500" /> Payment & Settlement
                                </h5>
                                <div className="text-xs space-y-1.5">
                                  <div className="flex items-center justify-between">
                                    <span className="text-text-secondary">Method:</span>
                                    <span className="font-semibold text-text-primary capitalize">
                                      {(o.payment?.paymentMethod || 'Cash on Delivery').replace(/_/g, ' ')}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <span className="text-text-secondary">Payment Status:</span>
                                    <span
                                      className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                                        o.paymentStatus === 'PAID'
                                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                      }`}
                                    >
                                      {o.paymentStatus || 'UNPAID'}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between pt-1 border-t border-border/40 font-bold">
                                    <span>Total:</span>
                                    <span className="text-sm font-mono text-primary">₹{Number(o.subtotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* Stepper Indicator */}
                            <div className="pt-2 px-1">
                              <div className="flex items-center justify-between text-xs font-semibold">
                                <div className="flex items-center gap-1.5 text-primary">
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Order Received
                                </div>
                                <div className={`h-0.5 flex-1 mx-2 ${o.status !== 'PENDING_FARMER_CONFIRMATION' && o.status !== 'PENDING' && o.status !== 'REJECTED' ? 'bg-primary' : 'bg-border'}`} />
                                <div
                                  className={`flex items-center gap-1.5 ${
                                    o.status !== 'PENDING_FARMER_CONFIRMATION' && o.status !== 'PENDING' && o.status !== 'REJECTED'
                                      ? 'text-primary'
                                      : 'text-text-secondary'
                                  }`}
                                >
                                  <Clock className="h-3.5 w-3.5" /> Farmer Accepted
                                </div>
                                <div className={`h-0.5 flex-1 mx-2 ${['DISPATCHED', 'READY_FOR_PICKUP', 'DELIVERED', 'COMPLETED'].includes(o.status) ? 'bg-primary' : 'bg-border'}`} />
                                <div
                                  className={`flex items-center gap-1.5 ${
                                    ['DISPATCHED', 'READY_FOR_PICKUP', 'DELIVERED', 'COMPLETED'].includes(o.status)
                                      ? 'text-primary font-bold'
                                      : 'text-text-secondary'
                                  }`}
                                >
                                  <Truck className="h-3.5 w-3.5" /> {o.fulfilmentMethod === 'pickup' ? 'Ready for Pickup' : 'Dispatched'}
                                </div>
                                <div className={`h-0.5 flex-1 mx-2 ${['DELIVERED', 'COMPLETED'].includes(o.status) ? 'bg-emerald-500' : 'bg-border'}`} />
                                <div
                                  className={`flex items-center gap-1.5 ${
                                    ['DELIVERED', 'COMPLETED'].includes(o.status)
                                      ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                      : 'text-text-secondary'
                                  }`}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Delivered & Completed
                                </div>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: CUSTOMER ORDERS & TRACKING                                         */}
      {/* ========================================================================= */}
      {activeTab === 'orders' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-border/80 bg-surface/90 overflow-hidden shadow-sm">
            <div className="p-4 border-b border-border/70">
              <h3 className="text-base font-bold text-text-primary">Order History & Delivery Status</h3>
              <p className="text-xs text-text-secondary">Track your direct farm purchases and delivery milestones</p>
            </div>

            {orders.length === 0 ? (
              <div className="py-16 text-center text-text-secondary">
                <Package className="h-10 w-10 mx-auto mb-2 text-text-secondary/50" />
                <p className="text-sm font-semibold">No orders placed yet</p>
                <p className="text-xs mt-1">Explore fresh regional produce and place your first direct order.</p>
                <AnimatedButton
                  variant="primary"
                  size="sm"
                  onClick={() => setActiveTab('browse')}
                  className="mt-4"
                >
                  Browse Produce
                </AnimatedButton>
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {orders.map((o) => {
                  const badge = getStatusBadge(o.status);
                  const isExpanded = expandedOrderId === o.id;
                  const itemCount = o.items?.length || 0;

                  return (
                    <div key={o.id} className="p-4 sm:p-5 transition-colors hover:bg-surface/50">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-mono font-bold text-primary bg-primary/10 px-2 py-0.5 rounded">
                              #{o.orderNumber || o.id.slice(0, 8)}
                            </span>
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${badge.bg}`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                              {badge.label}
                            </span>
                            <span className="text-[11px] font-semibold text-text-secondary bg-surface border border-border px-2 py-0.5 rounded-full">
                              {o.fulfilmentMethod === 'delivery' ? '🚚 Delivery' : '🏪 Farm Pickup'}
                            </span>
                          </div>
                          <p className="text-xs text-text-secondary">
                            Placed on {new Date(o.createdAt).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}
                            {o.farmer && ` • Farm: ${o.farmer.district || ''}${o.farmer.state ? `, ${o.farmer.state}` : ''}`}
                            {itemCount > 0 && ` • ${itemCount} produce item${itemCount === 1 ? '' : 's'}`}
                          </p>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-4 pt-2 sm:pt-0 border-t sm:border-t-0 border-border/40">
                          <div className="text-left sm:text-right">
                            <span className="text-base font-black text-text-primary font-mono">
                              ₹{Number(o.subtotal).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </span>
                            <p className="text-[10px] font-bold text-text-secondary uppercase">
                              {o.paymentStatus || 'UNPAID'}
                            </p>
                          </div>
                          <button
                            onClick={() => setExpandedOrderId(isExpanded ? null : o.id)}
                            className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold text-text-secondary hover:text-text-primary hover:bg-hover transition"
                          >
                            <span>{isExpanded ? 'Hide' : 'View Details'}</span>
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Expandable Order Details */}
                      <AnimatePresence>
                        {isExpanded && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            className="mt-4 pt-4 border-t border-border/60 space-y-4 overflow-hidden"
                          >
                            {/* Items Breakdown */}
                            <div className="bg-surface/60 rounded-xl border border-border/70 p-4 space-y-2">
                              <h4 className="text-xs font-bold uppercase tracking-wider text-text-secondary flex items-center gap-1.5">
                                <Package className="h-3.5 w-3.5 text-primary" />
                                Ordered Produce ({itemCount})
                              </h4>
                              {(!o.items || o.items.length === 0) ? (
                                <p className="text-xs text-text-secondary italic">Standard harvest basket order</p>
                              ) : (
                                <div className="divide-y divide-border/40">
                                  {o.items.map((item, idx) => (
                                    <div key={item.id || idx} className="py-2.5 flex items-center justify-between text-xs">
                                      <div>
                                        <p className="font-bold text-text-primary text-sm">
                                          {item.productName || item.cropName || 'Fresh Farm Produce'}
                                        </p>
                                        {item.variety && (
                                          <p className="text-[11px] text-text-secondary">Variety: {item.variety}</p>
                                        )}
                                        <p className="text-[11px] text-text-secondary">
                                          Quantity: <span className="font-semibold text-text-primary">{item.quantity} {item.unit || 'kg'}</span> @ ₹{Number(item.unitPrice).toFixed(2)}/{item.unit || 'kg'}
                                        </p>
                                      </div>
                                      <div className="text-right font-mono font-bold text-sm text-text-primary">
                                        ₹{Number(item.lineTotal || (item.quantity * item.unitPrice)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Details Grid */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div className="rounded-xl border border-border/70 bg-surface/60 p-3.5 text-xs space-y-1.5">
                                <span className="font-bold text-text-secondary text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                                  {o.fulfilmentMethod === 'delivery' ? (
                                    <Truck className="h-3.5 w-3.5 text-orange-500" />
                                  ) : (
                                    <Store className="h-3.5 w-3.5 text-indigo-500" />
                                  )}
                                  Fulfillment Details
                                </span>
                                <p className="font-bold text-text-primary capitalize text-sm">
                                  {o.fulfilmentMethod === 'delivery' ? 'Direct Farm Delivery' : 'Farm Gate Pickup'}
                                </p>
                                {o.fulfilmentMethod === 'delivery' ? (
                                  <p className="text-text-secondary text-[11px] leading-relaxed">
                                    Delivery Address: {formatAddress(o.deliveryAddress || o.delivery?.address) || 'Delivery address recorded'}
                                  </p>
                                ) : (
                                  <p className="text-text-secondary text-[11px] leading-relaxed">
                                    Pickup from Farm Parcel in {o.farmer?.district || 'Registered District'}{o.farmer?.state ? `, ${o.farmer.state}` : ''}.
                                  </p>
                                )}
                              </div>
                              <div className="rounded-xl border border-border/70 bg-surface/60 p-3.5 text-xs space-y-1.5">
                                <span className="font-bold text-text-secondary text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                                  <DollarSign className="h-3.5 w-3.5 text-emerald-500" />
                                  Payment Information
                                </span>
                                <div className="flex items-center justify-between">
                                  <span className="text-text-secondary">Method:</span>
                                  <span className="font-semibold text-text-primary capitalize">
                                    {(o.payment?.paymentMethod || 'Cash on Delivery').replace(/_/g, ' ')}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-text-secondary">Status:</span>
                                  <span
                                    className={`font-bold px-2 py-0.5 rounded text-[10px] ${
                                      o.paymentStatus === 'PAID'
                                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                    }`}
                                  >
                                    {o.paymentStatus || 'UNPAID'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Visual Stepper */}
                            <div className="pt-2 px-1">
                              <div className="flex items-center justify-between text-xs font-semibold py-2">
                                <div className="flex items-center gap-1.5 text-primary">
                                  <CheckCircle2 className="h-4 w-4" /> Order Placed
                                </div>
                                <div className={`h-0.5 flex-1 mx-2 ${o.status !== 'PENDING_FARMER_CONFIRMATION' && o.status !== 'PENDING' && o.status !== 'REJECTED' ? 'bg-primary' : 'bg-border'}`} />
                                <div
                                  className={`flex items-center gap-1.5 ${
                                    o.status !== 'PENDING_FARMER_CONFIRMATION' && o.status !== 'PENDING' && o.status !== 'REJECTED'
                                      ? 'text-primary'
                                      : 'text-text-secondary'
                                  }`}
                                >
                                  <Clock className="h-4 w-4" /> Farmer Accepted
                                </div>
                                <div className={`h-0.5 flex-1 mx-2 ${['DISPATCHED', 'READY_FOR_PICKUP', 'DELIVERED', 'COMPLETED'].includes(o.status) ? 'bg-primary' : 'bg-border'}`} />
                                <div
                                  className={`flex items-center gap-1.5 ${
                                    ['DISPATCHED', 'READY_FOR_PICKUP', 'DELIVERED', 'COMPLETED'].includes(o.status)
                                      ? 'text-primary font-bold'
                                      : 'text-text-secondary'
                                  }`}
                                >
                                  <Truck className="h-4 w-4" />{' '}
                                  {o.fulfilmentMethod === 'pickup' ? 'Ready for Pickup' : 'Dispatched'}
                                </div>
                                <div className={`h-0.5 flex-1 mx-2 ${['DELIVERED', 'COMPLETED'].includes(o.status) ? 'bg-emerald-500' : 'bg-border'}`} />
                                <div
                                  className={`flex items-center gap-1.5 ${
                                    ['DELIVERED', 'COMPLETED'].includes(o.status)
                                      ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                      : 'text-text-secondary'
                                  }`}
                                >
                                  <CheckCircle2 className="h-4 w-4" /> Delivered
                                </div>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* SLIDE-OVER SHOPPING CART DRAWER                                           */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {cartOpen && (
          <div className="fixed inset-0 z-50 flex justify-end">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setCartOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            />

            {/* Slide-out Drawer */}
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 280 }}
              className="relative w-full max-w-md bg-surface/95 backdrop-blur-2xl border-l border-border/80 h-full flex flex-col justify-between shadow-2xl z-10"
            >
              {/* Drawer Header */}
              <div className="p-5 border-b border-border/70 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShoppingCart className="h-5 w-5 text-primary" />
                  <h3 className="text-lg font-bold text-text-primary">Your Harvest Cart</h3>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                    {cartItemsCount}
                  </span>
                </div>
                <button
                  onClick={() => setCartOpen(false)}
                  className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-hover"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar">
                {cartItemsCount === 0 ? (
                  <div className="py-20 text-center text-text-secondary">
                    <ShoppingCart className="h-12 w-12 mx-auto mb-2 text-text-secondary/40" />
                    <p className="text-sm font-semibold">Your cart is empty</p>
                    <p className="text-xs mt-1">Browse fresh regional produce to add items.</p>
                  </div>
                ) : (
                  cart.items.map((item) => (
                    <div
                      key={item.item_id}
                      className="rounded-xl border border-border/70 bg-surface/80 p-3.5 flex items-center justify-between gap-3 shadow-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <h4 className="text-sm font-bold text-text-primary truncate">
                          {item.crop_crop_name || 'Produce Item'}
                        </h4>
                        <p className="text-xs text-text-secondary">
                          {item.item_quantity} {item.listing_unit} × ₹{item.listing_expected_price}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-black text-text-primary">
                          ₹{Number(item.item_quantity) * Number(item.listing_expected_price)}
                        </p>
                        <button
                          onClick={() => removeCartItem(item.item_id)}
                          className="text-xs text-destructive hover:underline flex items-center gap-1 mt-1"
                        >
                          <Trash2 className="h-3 w-3" /> Remove
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Drawer Footer & Checkout Options */}
              {cartItemsCount > 0 && (
                <div className="p-5 border-t border-border/80 bg-surface/90 space-y-4">
                  {/* Delivery / Pickup Choice */}
                  <div className="space-y-1.5">
                    <span className="text-xs font-semibold text-text-secondary block">
                      Fulfilment Method
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setFulfilmentMethod('pickup')}
                        className={`py-2 px-3 text-xs font-bold rounded-xl border text-center transition-all ${
                          fulfilmentMethod === 'pickup'
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border text-text-secondary hover:border-primary/40'
                        }`}
                      >
                        🚜 Farm Pickup
                      </button>
                      <button
                        type="button"
                        onClick={() => setFulfilmentMethod('delivery')}
                        className={`py-2 px-3 text-xs font-bold rounded-xl border text-center transition-all ${
                          fulfilmentMethod === 'delivery'
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border text-text-secondary hover:border-primary/40'
                        }`}
                      >
                        🚚 Direct Delivery
                      </button>
                    </div>
                  </div>

                  {fulfilmentMethod === 'delivery' && (
                    <div>
                      <label className="text-xs font-semibold text-text-secondary block mb-1">
                        Delivery Address / Landmark
                      </label>
                      <input
                        required
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.target.value)}
                        placeholder="House / Mandi / Shop delivery address..."
                        className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-xs text-text-primary focus:border-primary focus:outline-none"
                      />
                    </div>
                  )}

                  {/* Subtotal */}
                  <div className="flex items-baseline justify-between border-t border-border/60 pt-3">
                    <span className="text-sm font-semibold text-text-secondary">Subtotal</span>
                    <span className="text-2xl font-black text-text-primary">₹{cartSubtotal}</span>
                  </div>

                  {/* Checkout Button */}
                  <AnimatedButton
                    variant="primary"
                    size="lg"
                    isLoading={checkoutLoading}
                    onClick={checkout}
                    className="w-full shadow-lg shadow-primary/25"
                    icon={<ArrowRight className="h-4 w-4" />}
                  >
                    Confirm & Place Order (Cash/Offline)
                  </AnimatedButton>
                  <p className="text-[11px] text-text-secondary text-center">
                    Pay securely upon pickup or direct farm dispatch
                  </p>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </PageTransition>
  );
}
