import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ROUTES } from '@/config/routes';
import { apiClient } from '@/lib/axios';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { PageTransition } from '@/components/common/PageTransition';
import { Eye, EyeOff, Loader2, ArrowRight, Sprout, ShoppingBag, Sparkles, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/context/AuthContext';

const signupSchema = z.object({
  name: z.string().min(2, { message: 'Full name must be at least 2 characters' }),
  email: z.string().email({ message: 'Please enter a valid email address' }),
  password: z.string().min(6, { message: 'Password must be at least 6 characters' }),
  phoneNumber: z.string().optional(),
});

type SignupFormValues = z.infer<typeof signupSchema>;

export function SignupPage() {
  const [isLoading, setIsLoading] = useState(false);
  const [selectedRole, setSelectedRole] = useState<'farmer' | 'buyer'>('farmer');
  const [showPassword, setShowPassword] = useState(false);
  const { login } = useAuth();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupSchema),
  });

  const onSubmit = async (data: SignupFormValues) => {
    setIsLoading(true);
    try {
      // 1. Register user with selected role (farmer or buyer)
      await apiClient.post('/auth/register', {
        ...data,
        role: selectedRole,
      });

      // 2. Automatically sign them in
      const loginResponse = await apiClient.post('/auth/login', {
        email: data.email,
        password: data.password,
      });

      toast.success(`Welcome to AgriSense! Signed up as ${selectedRole === 'farmer' ? 'Farmer' : 'Customer'}`);

      // 3. Store auth state
      login(loginResponse.data.accessToken, loginResponse.data.user);
    } catch (error: any) {
      toast.error(error.response?.data?.message || 'Failed to create account. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSignup = () => {
    window.location.href = 'http://localhost:5000/auth/google';
  };

  return (
    <PageTransition>
      <div className="relative min-h-screen bg-background flex flex-col justify-center items-center py-12 px-4 sm:px-6 lg:px-8 overflow-hidden">
        {/* Ambient atmospheric glows */}
        <div className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[600px] h-[600px] bg-primary/15 rounded-full blur-[140px]" />
        <div className="pointer-events-none absolute bottom-0 left-1/4 w-[400px] h-[400px] bg-emerald-500/10 rounded-full blur-[120px]" />

        {/* Brand Header */}
        <div className="relative z-10 w-full max-w-lg flex flex-col items-center mb-6 text-center">
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', damping: 20, stiffness: 200 }}
            className="relative mb-3 group"
          >
            <div className="absolute -inset-2 bg-gradient-to-r from-primary to-emerald-400 rounded-3xl blur opacity-30 group-hover:opacity-60 transition duration-500" />
            <div className="relative p-2 bg-surface rounded-2xl border border-white/10 shadow-xl">
              <img
                src="/logo.png"
                alt="AgriSense Logo"
                className="w-14 h-14 object-contain rounded-xl drop-shadow-md"
              />
            </div>
          </motion.div>

          <h1 className="text-2xl sm:text-3xl font-heading font-black tracking-tight text-text-primary">
            Join AgriSense
          </h1>
          <p className="mt-1 text-xs sm:text-sm font-medium text-primary flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-primary" />
            Agricultural Intelligence & Direct Farm Marketplace
          </p>
        </div>

        {/* Signup Card */}
        <motion.div
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.1, duration: 0.4 }}
          className="relative z-10 w-full max-w-lg"
        >
          <Card className="glass-card-elevated border-white/10 shadow-2xl backdrop-blur-xl">
            <CardContent className="p-6 sm:p-8">
              {/* Role Selection */}
              <div className="mb-6">
                <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-2">
                  Choose your account type
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {/* Farmer Option */}
                  <button
                    type="button"
                    onClick={() => setSelectedRole('farmer')}
                    className={`relative p-3.5 rounded-xl border text-left transition-all ${
                      selectedRole === 'farmer'
                        ? 'border-primary bg-primary/10 shadow-sm ring-1 ring-primary'
                        : 'border-border/60 bg-surface/60 hover:border-border hover:bg-surface'
                    }`}
                  >
                    {selectedRole === 'farmer' && (
                      <CheckCircle2 className="w-4 h-4 text-primary absolute top-2.5 right-2.5" />
                    )}
                    <div className="w-8 h-8 rounded-lg bg-primary/20 flex items-center justify-center text-primary mb-2">
                      <Sprout className="w-4 h-4" />
                    </div>
                    <div className="font-semibold text-sm text-text-primary">Farmer / Producer</div>
                    <div className="text-[11px] text-text-muted mt-0.5 leading-tight">
                      Manage parcels, crops, weather, & sell produce directly
                    </div>
                  </button>

                  {/* Customer / Buyer Option */}
                  <button
                    type="button"
                    onClick={() => setSelectedRole('buyer')}
                    className={`relative p-3.5 rounded-xl border text-left transition-all ${
                      selectedRole === 'buyer'
                        ? 'border-primary bg-primary/10 shadow-sm ring-1 ring-primary'
                        : 'border-border/60 bg-surface/60 hover:border-border hover:bg-surface'
                    }`}
                  >
                    {selectedRole === 'buyer' && (
                      <CheckCircle2 className="w-4 h-4 text-primary absolute top-2.5 right-2.5" />
                    )}
                    <div className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center text-emerald-400 mb-2">
                      <ShoppingBag className="w-4 h-4" />
                    </div>
                    <div className="font-semibold text-sm text-text-primary">Buyer / Customer</div>
                    <div className="text-[11px] text-text-muted mt-0.5 leading-tight">
                      Discover fresh harvest, compare prices, & order direct
                    </div>
                  </button>
                </div>
              </div>

              {/* Form */}
              <form onSubmit={handleSubmit(onSubmit)} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                    Full Name
                  </label>
                  <Input
                    {...register('name')}
                    type="text"
                    placeholder="e.g. Ramesh Kumar"
                    autoComplete="name"
                    className={`bg-surface/80 border-border/60 text-text-primary focus:border-primary focus:ring-1 focus:ring-primary/50 transition-all ${
                      errors.name ? 'border-error focus-visible:ring-error' : ''
                    }`}
                  />
                  {errors.name && (
                    <p className="mt-1 text-xs text-error font-medium">{errors.name.message}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                    Email address
                  </label>
                  <Input
                    {...register('email')}
                    type="email"
                    placeholder="name@example.com"
                    autoComplete="email"
                    className={`bg-surface/80 border-border/60 text-text-primary focus:border-primary focus:ring-1 focus:ring-primary/50 transition-all ${
                      errors.email ? 'border-error focus-visible:ring-error' : ''
                    }`}
                  />
                  {errors.email && (
                    <p className="mt-1 text-xs text-error font-medium">{errors.email.message}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <Input
                      {...register('password')}
                      type={showPassword ? 'text' : 'password'}
                      placeholder="At least 6 characters"
                      autoComplete="new-password"
                      className={`bg-surface/80 border-border/60 text-text-primary pr-10 focus:border-primary focus:ring-1 focus:ring-primary/50 transition-all ${
                        errors.password ? 'border-error focus-visible:ring-error' : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary transition-colors"
                      tabIndex={-1}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {errors.password && (
                    <p className="mt-1 text-xs text-error font-medium">{errors.password.message}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">
                    Phone Number <span className="text-text-muted font-normal">(Optional)</span>
                  </label>
                  <Input
                    {...register('phoneNumber')}
                    type="tel"
                    placeholder="+91 98765 43210"
                    autoComplete="tel"
                    className="bg-surface/80 border-border/60 text-text-primary focus:border-primary focus:ring-1 focus:ring-primary/50 transition-all"
                  />
                </div>

                <Button
                  type="submit"
                  className="w-full mt-4 bg-gradient-to-r from-primary to-emerald-600 hover:from-primary/95 hover:to-emerald-500 text-white font-semibold py-2.5 shadow-lg shadow-primary/25 transition-all duration-300 transform active:scale-[0.98]"
                  disabled={isLoading}
                >
                  {isLoading ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Setting up your account...
                    </span>
                  ) : (
                    <span className="flex items-center justify-center gap-2">
                      Create Account as {selectedRole === 'farmer' ? 'Farmer' : 'Customer'}
                      <ArrowRight className="w-4 h-4" />
                    </span>
                  )}
                </Button>
              </form>

              {/* Divider */}
              <div className="mt-5">
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-border/60" />
                  </div>
                  <div className="relative flex justify-center text-xs">
                    <span className="px-2.5 bg-surface text-text-muted font-medium">Or continue with</span>
                  </div>
                </div>

                {/* Google OAuth Button */}
                <div className="mt-4">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full border-border/80 bg-surface/50 hover:bg-surface text-text-primary transition-all flex items-center justify-center gap-2 py-2"
                    onClick={handleGoogleSignup}
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      />
                    </svg>
                    <span className="text-sm font-medium">Continue with Google</span>
                  </Button>
                </div>
              </div>

              {/* Footer link */}
              <div className="mt-6 text-center">
                <p className="text-xs text-text-secondary">
                  Already have an account?{' '}
                  <Link
                    to={ROUTES.LOGIN}
                    className="font-semibold text-primary hover:text-primary/80 transition-colors inline-flex items-center gap-0.5"
                  >
                    Sign in here
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                </p>
              </div>
            </CardContent>
          </Card>
        </motion.div>

        {/* Micro-footer */}
        <p className="relative z-10 mt-6 text-center text-xs text-text-muted">
          By signing up, you agree to AgriSense's Terms of Service and Privacy Policy.
        </p>
      </div>
    </PageTransition>
  );
}
