import jwt from 'jsonwebtoken'
import bcrypt from 'bcrypt'
import { User } from '../models/index.js'
import { HttpError } from '../utils/errors.js'
import { login, register } from '../validators/index.js'

export function auth(config) {
  function send(res, u, status) {
    const user = { id: String(u._id), name: u.name, email: u.email }
    const token = jwt.sign({ sub: user.id }, config.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1h' })
    res.status(status).json({ data: { token, user } })
  }
  return {
    async register(req, res) {
      const { name, email, password } = register.parse(req.body)
      const passwordHash = await bcrypt.hash(password, 12)
      try {
        send(res, await User.create({ name, email, passwordHash }), 201)
      } catch (e) {
        if (e.code === 11000) throw new HttpError(409, 'An account already uses this email.')
        throw e
      }
    },
    async login(req, res) {
      const { email, password } = login.parse(req.body)
      const user = await User.findOne({ email }).select('+passwordHash')
      if (!user || !(await bcrypt.compare(password, user.passwordHash)))
        throw new HttpError(401, 'Email or password is incorrect.')
      send(res, user, 200)
    },
    verify(req, res, next) {
      try {
        const token = req.get('Authorization')?.match(/^Bearer (\S+)$/)?.[1]
        const { sub } = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] })
        if (!/^[a-f0-9]{24}$/.test(sub)) throw Error()
        req.userId = sub
      } catch {
        throw new HttpError(401, 'Please sign in again.')
      }
      next()
    },
  }
}
