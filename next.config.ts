import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
	poweredByHeader: false,
	distDir: process.env.HISTORY_TEST_BUILD === '1' ? '.next-test' : '.next',
	outputFileTracingRoot: process.cwd(),
	// 原生模块交给 Node require，避免 Next 把 sqlite-vec 的预编译扩展打进 server bundle。
	serverExternalPackages: ['better-sqlite3', 'sqlite-vec']
}

export default nextConfig
